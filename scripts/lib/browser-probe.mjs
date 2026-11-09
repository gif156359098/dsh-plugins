/**
 * 浏览器端自动验证工装：无头 Chrome + CDP 驱动真实的 DSH Web 页面。
 *
 * 为什么需要它（见 AGENTS.md「浏览器端自动验证」一节）：
 *   - 插件/补丁的客户端行为只有在**真实页面 + 真实会话**上才能确认（DOM 契约、官方
 *     槽位、滚动锚定、console 异常都只有运行时才暴露）；
 *   - 用户不必手动点开页面复现，会话可以自己跑断言（本次实测正是靠 console 里的
 *     未捕获异常发现"single 槽位已被官方占用"，若靠肉眼根本看不出来）。
 *
 * 工装自身不落任何状态到仓库：Chrome profile 放系统临时目录，可 `--keep-open` 复用。
 * **铁律：不重启、不杀用户的 dsh web 与浏览器**；只回收本工装自己 launch 的 Chrome。
 */
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { spawn } from 'node:child_process'
import { mintAuthCookie } from './browser-auth.mjs'

export const DEFAULT_ORIGIN = 'http://127.0.0.1:3080'
export const DEFAULT_PORT = 9333
export const DEFAULT_PROFILE_DIR = path.join(os.tmpdir(), 'dsh-browser-probe-profile')

/** 常见 Chrome 安装位置 + CHROME_PATH 覆盖。 */
export function findChrome(explicit) {
  const candidates = [
    explicit,
    process.env.CHROME_PATH,
    'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
    'C:\\Program Files (x86)\\Google\\Chrome\\Application\\chrome.exe',
    path.join(process.env.LOCALAPPDATA ?? '', 'Google', 'Chrome', 'Application', 'chrome.exe'),
    'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe',
    'C:\\Program Files\\Microsoft\\Edge\\Application\\msedge.exe',
  ]
  for (const candidate of candidates) {
    if (candidate && fs.existsSync(candidate)) return candidate
  }
  throw new Error('找不到 chrome/msedge 可执行文件，请用 --chrome <path> 或 CHROME_PATH 指定')
}

async function debuggerVersion(port) {
  try {
    const response = await fetch('http://127.0.0.1:' + port + '/json/version')
    return response.ok ? await response.json() : null
  } catch {
    return null
  }
}

/**
 * 复用或启动一个带远程调试端口的 Chrome。
 * @returns {Promise<{launched: boolean, pid: number|null, version: object|null}>}
 */
export async function ensureChrome(options = {}) {
  const port = options.port ?? DEFAULT_PORT
  const existing = await debuggerVersion(port)
  if (existing) return { launched: false, pid: null, version: existing }
  const profileDir = options.profileDir ?? DEFAULT_PROFILE_DIR
  fs.mkdirSync(profileDir, { recursive: true })
  const executable = findChrome(options.chromePath)
  const args = [
    '--remote-debugging-port=' + port,
    '--user-data-dir=' + profileDir,
    '--no-first-run',
    '--no-default-browser-check',
    '--disable-features=Translate,CalculateNativeWinOcclusion',
    '--disable-backgrounding-occluded-windows',
    '--disable-renderer-backgrounding',
    '--disable-background-timer-throttling',
    '--window-size=1600,1000',
    ...(options.headless === false ? [] : ['--headless=new']),
    ...(options.extraArgs ?? []),
    'about:blank',
  ]
  const child = spawn(executable, args, { detached: true, stdio: 'ignore' })
  child.unref()
  for (let i = 0; i < 80; i += 1) {
    await new Promise((resolve) => setTimeout(resolve, 500))
    const version = await debuggerVersion(port)
    if (version) return { launched: true, pid: child.pid ?? null, version }
  }
  throw new Error('Chrome 调试端口未就绪: ' + port)
}

/** 一个 CDP 连接（页面级）。 */
export class CdpSession {
  constructor() {
    this.ws = null
    this.seq = 0
    this.waiting = new Map()
    this.handlers = []
    /** 页面 console（含 debug/log/warn/error）。 */
    this.consoleLogs = []
    /** 未捕获异常（Runtime.exceptionThrown）。 */
    this.pageErrors = []
    this.chromeLaunched = false
    this.chromePid = null
  }

  static async connect(wsUrl) {
    const ws = new WebSocket(wsUrl)
    await new Promise((resolve, reject) => {
      ws.onopen = () => resolve()
      ws.onerror = () => reject(new Error('CDP WebSocket 连接失败: ' + wsUrl))
    })
    const session = new CdpSession()
    session.ws = ws
    ws.onmessage = (event) => {
      const message = JSON.parse(event.data)
      if (message.id !== undefined && session.waiting.has(message.id)) {
        const pending = session.waiting.get(message.id)
        session.waiting.delete(message.id)
        if (message.error) pending.reject(new Error(message.error.message))
        else pending.resolve(message.result)
        return
      }
      if (message.method) {
        session.capture(message)
        for (const handler of session.handlers) handler(message)
      }
    }
    return session
  }

  capture(message) {
    if (message.method === 'Runtime.consoleAPICalled') {
      const text = (message.params.args ?? [])
        .map((arg) => arg.value ?? arg.description ?? '')
        .join(' ')
      this.consoleLogs.push({ type: message.params.type ?? 'log', text })
    }
    if (message.method === 'Runtime.exceptionThrown') {
      const details = message.params.exceptionDetails ?? {}
      this.pageErrors.push(
        String(details.exception?.description ?? details.exception?.value ?? details.text ?? ''),
      )
    }
  }

  on(handler) {
    this.handlers.push(handler)
  }

  /** 只看关心的 console 行（默认：错误与带插件前缀的行）。 */
  interestingLogs(pattern) {
    const match = pattern ?? /error|uncaught|turn-fold|TypeError|ReferenceError/i
    return this.consoleLogs.filter((entry) => match.test(entry.text) || entry.type === 'error')
  }

  send(method, params = {}, timeoutMs = 60_000) {
    const id = ++this.seq
    return new Promise((resolve, reject) => {
      this.waiting.set(id, { resolve, reject })
      this.ws.send(JSON.stringify({ id, method, params }))
      setTimeout(() => {
        if (this.waiting.has(id)) {
          this.waiting.delete(id)
          reject(new Error('CDP 超时: ' + method))
        }
      }, timeoutMs)
    })
  }

  /** 在页面里求值（returnByValue + awaitPromise）；页面异常会抛出。 */
  async eval(expression) {
    const result = await this.send('Runtime.evaluate', {
      expression,
      returnByValue: true,
      awaitPromise: true,
    })
    if (result.exceptionDetails) {
      const details = result.exceptionDetails
      throw new Error(
        '页面求值异常: ' +
          String(details.exception?.description ?? details.exception?.value ?? details.text),
      )
    }
    return result.result.value
  }

  async navigate(url) {
    await this.send('Page.navigate', { url })
  }

  /** 断开连接；killChrome=true 时回收本工装 launch 的那个 Chrome（复用来的不动）。 */
  close(options = {}) {
    try {
      this.ws?.close()
    } catch {
      /* 关闭失败无所谓 */
    }
    if (options.killChrome !== false && this.chromeLaunched && this.chromePid) {
      try {
        process.kill(this.chromePid)
      } catch {
        /* 已经退出 */
      }
    }
  }
}

/**
 * 打开 DSH Web：复用/启动 Chrome → 新开或复用页面 → 注入认证 cookie → 导航。
 * @param {{origin?: string, port?: number, profileDir?: string, headless?: boolean,
 *   path?: string, chromePath?: string, extraArgs?: string[]}} [options]
 */
export async function openApp(options = {}) {
  const origin = (options.origin ?? DEFAULT_ORIGIN).replace(/\/+$/, '')
  const port = options.port ?? DEFAULT_PORT
  const launched = await ensureChrome({
    port,
    profileDir: options.profileDir ?? DEFAULT_PROFILE_DIR,
    headless: options.headless,
    chromePath: options.chromePath,
    extraArgs: options.extraArgs,
  })
  const list = await (await fetch('http://127.0.0.1:' + port + '/json/list')).json()
  // 优先选"正在打开 DSH 的标签"，避免多标签时挂到 about:blank 上（只读场景尤为重要）
  let page =
    list.find((target) => target.type === 'page' && String(target.url).startsWith(origin)) ??
    list.find((target) => target.type === 'page')
  if (!page) {
    page = await (
      await fetch('http://127.0.0.1:' + port + '/json/new?about:blank', { method: 'PUT' })
    ).json()
  }
  const session = await CdpSession.connect(page.webSocketDebuggerUrl)
  session.chromeLaunched = launched.launched
  session.chromePid = launched.pid
  await session.send('Page.enable')
  await session.send('Runtime.enable')
  await session.send('Network.enable')
  const cookie = mintAuthCookie(origin, { home: options.home })
  await session.send('Network.setCookie', {
    name: cookie.name,
    value: cookie.value,
    domain: new URL(origin).hostname,
    path: '/',
    httpOnly: true,
    sameSite: 'Strict',
  })
  // navigate: false —— 挂到"别人正在操作的页面"上读数据，不要重新加载（会清掉页面内状态）
  if (options.navigate !== false) await session.navigate(origin + (options.path ?? '/'))
  return session
}

/** 轮询直到表达式为真（返回其值），超时抛错。 */
export async function waitFor(session, expression, options = {}) {
  const timeoutMs = options.timeoutMs ?? 30_000
  const intervalMs = options.intervalMs ?? 250
  const deadline = Date.now() + timeoutMs
  let last
  for (;;) {
    try {
      last = await session.eval(expression)
      if (last) return last
    } catch (error) {
      last = String(error.message ?? error)
    }
    if (Date.now() > deadline) {
      throw new Error('等待超时: ' + expression + '（最后取值 ' + JSON.stringify(last) + '）')
    }
    await new Promise((resolve) => setTimeout(resolve, intervalMs))
  }
}

/** 等应用外壳就绪（会话视口或侧栏出现）。 */
export function waitForApp(session, options = {}) {
  return waitFor(
    session,
    "!!document.querySelector('[data-conversation-scroll]') || !!document.querySelector('nav,aside')",
    { timeoutMs: options.timeoutMs ?? 30_000 },
  )
}

/** 会话视口指标表达式：滚动位置 / 行数 / 折叠隐藏行 / 官方「加载更早」按钮。 */
export const EXPR_CONVERSATION =
  "(() => {" +
  " const sp = document.querySelector('[data-conversation-scroll]');" +
  " if (!sp) return { hasScrollport: false };" +
  " const flow = document.querySelector('[data-chat-flow]');" +
  " let olderButton = null;" +
  " if (flow) { for (const child of Array.from(flow.children)) {" +
  "   if (child.hasAttribute('data-chat-flow-key')) continue;" +
  "   const button = child.querySelector('button');" +
  "   if (button) { olderButton = { text: (button.textContent || '').trim().slice(0, 20), disabled: button.disabled }; break; } } }" +
  " return { hasScrollport: true," +
  "   scrollTop: Math.round(sp.scrollTop), viewportHeight: sp.clientHeight, scrollHeight: sp.scrollHeight," +
  "   rows: document.querySelectorAll('[data-chat-flow-key]').length," +
  "   foldedRows: document.querySelectorAll('[data-turn-process-hidden]').length," +
  "   olderButton };" +
  "})()"

/** 场景：读取会话视口指标（默认就用它做「续页 / 回收」前后对比）。 */
export async function scenarioConversation(session, options = {}) {
  await waitForApp(session, options)
  await waitFor(session, "!!document.querySelector('[data-conversation-scroll]')", {
    timeoutMs: options.timeoutMs ?? 30_000,
  })
  return session.eval(EXPR_CONVERSATION)
}

/** 侧栏「插件」页入口的点击表达式（按可见文案，语言为 zh）。 */
export const EXPR_OPEN_PLUGINS_PAGE =
  "(() => { const list = [...document.querySelectorAll('button,a,[role=button],[role=tab],[role=menuitem]')];" +
  " const target = list.find((element) => (element.textContent || '').trim() === '插件');" +
  " if (!target) return false; target.click(); return true; })()"

/**
 * 场景：打开侧栏「插件」页 → 进入某个组合包页面 → 返回配置表单的断言数据。
 * @param {CdpSession} session
 * @param {string} bundle 组合包名（页面显示时省略 scope，如 `dsh-turn-fold`）
 */
export async function scenarioPluginCard(session, bundle, options = {}) {
  await waitForApp(session, options)
  await waitFor(session, EXPR_OPEN_PLUGINS_PAGE, { timeoutMs: options.timeoutMs ?? 30_000 })
  // 侧栏「插件」首次点击有时只是聚焦侧栏（面板状态相关），补一次点击提高成功率
  await new Promise((resolve) => setTimeout(resolve, 800))
  await session.eval(EXPR_OPEN_PLUGINS_PAGE)
  // 页面显示的是**缩短后的**组合包名（去掉 scope 与 `dsh-` 前缀，例：
  // `@gif156359098/dsh-turn-fold` → `turn-fold`），因此按"后缀匹配"定位标题按钮。
  // 先等列表渲染出可点击标题（拿不到时**返回诊断**而不是干等超时，便于排查页面形态变化）。
  const shortName = (bundle.split('/').pop() ?? bundle).replace(/^dsh-/, '')
  // 侧栏也有若干按钮，单看「按钮数 >= 3」会在插件页渲染前就提前返回；先等插件页标志按钮出现。
  await waitFor(
    session,
    "(() => [...document.querySelectorAll('button')].some((element) => (element.textContent || '').trim() === '添加插件'))()",
    { timeoutMs: options.timeoutMs ?? 30_000 },
  )
  // 注意：侧栏本身就有 7 个按钮，「按钮数 >= 3」会立刻返回，早于插件页列表渲染。
  // 必须等到**目标组合包标题按钮**出现（按短名/全名后缀匹配），不能用按钮总数当就绪信号。
  const readTitles =
    "(() => [...document.querySelectorAll('button')]" +
    " .map((element) => (element.textContent || '').trim())" +
    " .filter((text) => text.length > 0 && text.length <= 40 && !/^(保存|取消|添加插件|卸载|配置)$/.test(text)))()"
  let titles = await session.eval(readTitles)
  let hit = titles.find(
    (text) => text === shortName || text === bundle || text.endsWith(shortName),
  )
  const deadline = Date.now() + (options.timeoutMs ?? 30_000)
  while (!hit && Date.now() < deadline) {
    await new Promise((resolve) => setTimeout(resolve, 250))
    titles = await session.eval(readTitles)
    hit = titles.find(
      (text) => text === shortName || text === bundle || text.endsWith(shortName),
    )
  }
  if (!hit) {
    return {
      opened: false,
      bundle,
      reason: '插件页未找到该组合包的标题按钮（页面形态可能已变化）',
      visibleTitles: titles.slice(0, 30),
    }
  }
  const clicked = await session.eval(
    "(() => { const wanted = " +
      JSON.stringify(hit) +
      "; const node = [...document.querySelectorAll('button')].find((element) => (element.textContent || '').trim() === wanted);" +
      ' if (!node) return false; node.click(); return true; })()',
  )
  await new Promise((resolve) => setTimeout(resolve, options.settleMs ?? 1500))
  const form = await session.eval(
    "(() => ({ labels: [...document.querySelectorAll('label')].map((l) => (l.textContent || '').trim())," +
      " checkboxes: document.querySelectorAll('input[type=checkbox]').length," +
      " numbers: document.querySelectorAll('input[type=number]').length," +
      " saveButtons: [...document.querySelectorAll('button')].filter((b) => /^保存$/.test((b.textContent || '').trim())).length }))()",
  )
  return { opened: clicked === true, bundle, ...form }
}
