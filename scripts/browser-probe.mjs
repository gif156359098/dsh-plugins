#!/usr/bin/env node
/**
 * 浏览器端自动验证 CLI（无头 Chrome + CDP 驱动真实 DSH Web 页面）。
 *
 * 用法（详见 AGENTS.md「浏览器端自动验证」）：
 *   node scripts/browser-probe.mjs --check-auth
 *   node scripts/browser-probe.mjs --scenario conversation
 *   node scripts/browser-probe.mjs --scenario plugins-card --bundle dsh-turn-fold
 *   node scripts/browser-probe.mjs --eval "document.title"
 *   node scripts/browser-probe.mjs --wait "!!window.__ready"
 *   node scripts/browser-probe.mjs --poll "<expr>" --seconds 120 --interval 10
 *
 * 通用选项：
 *   --origin <url>        默认 http://127.0.0.1:3080
 *   --port <n>            Chrome 调试端口（复用同端口的实例），默认 9333
 *   --profile <dir>       Chrome user-data-dir，默认系统临时目录
 *   --chrome <path>       chrome/msedge 可执行文件（或用 CHROME_PATH 环境变量）
 *   --headful             显示窗口（默认 --headless=new；冻结类复现需要真实窗口时用）
 *   --keep-open           结束后保留 Chrome（下次复用，省启动时间）
 *   --json                输出 JSON（默认人类可读）
 *   --assert-no-errors    页面出现未捕获异常时以退出码 1 结束
 *   --quiet               不打印页面 console（仅打印结果）
 *
 * 铁律：本脚本只回收**自己 launch** 的 Chrome；绝不重启/结束用户的 dsh web 与浏览器。
 */
import path from 'node:path'
import { writeFile } from 'node:fs/promises'
import { pathToFileURL } from 'node:url'
import {
  DEFAULT_ORIGIN,
  DEFAULT_PORT,
  DEFAULT_PROFILE_DIR,
  EXPR_CONVERSATION,
  openApp,
  waitForApp,
  scenarioConversation,
  scenarioPluginCard,
  waitFor,
} from './lib/browser-probe.mjs'
import { mintAuthCookie } from './lib/browser-auth.mjs'

function parseArgs(argv) {
  const options = { origin: DEFAULT_ORIGIN, port: DEFAULT_PORT, profileDir: DEFAULT_PROFILE_DIR }
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i]
    const next = () => argv[(i += 1)]
    if (arg === '--check-auth') options.checkAuth = true
    else if (arg === '--eval') options.eval = next()
    else if (arg === '--wait') options.wait = next()
    else if (arg === '--poll') options.poll = next()
    else if (arg === '--scenario') options.scenario = next()
    else if (arg === '--bundle') options.bundle = next()
    else if (arg === '--path') options.path = next()
    else if (arg === '--origin') options.origin = next()
    else if (arg === '--port') options.port = Number(next())
    else if (arg === '--profile') options.profileDir = next()
    else if (arg === '--chrome') options.chromePath = next()
    else if (arg === '--timeout') options.timeoutMs = Number(next())
    else if (arg === '--seconds') options.seconds = Number(next())
    else if (arg === '--interval') options.intervalMs = Number(next()) * 1000
    else if (arg === '--headful') options.headless = false
    else if (arg === '--keep-open') options.keepOpen = true
    else if (arg === '--json') options.json = true
    else if (arg === '--assert-no-errors') options.assertNoErrors = true
    else if (arg === '--quiet') options.quiet = true
    else if (arg === '--no-wait') options.waitForApp = false
    else if (arg === '--no-navigate') options.noNavigate = true
    else if (arg === '--click') options.click = next()
    else if (arg === '--screenshot') options.screenshot = next()
    else if (arg === '--settle') options.settleMs = Number(next())
    else if (arg === '--script') options.script = next()
    else if (arg === '--click-text') options.clickText = next()
    else if (arg === '--wait-text') options.waitText = next()
    else if (arg === '--help' || arg === '-h') options.help = true
    else if (arg.startsWith('--')) {
      // 透传给 --script 场景的任意选项：--recycle-seconds 150 → options.recycleSeconds
      const key = arg.slice(2).replace(/-([a-z])/g, (_, letter) => letter.toUpperCase())
      options[key] = next()
    } else throw new Error('未知参数: ' + arg)
  }
  return options
}

const HELP = [
  '用法: node scripts/browser-probe.mjs <动作> [选项]',
  '',
  '动作（互斥，取其一）:',
  '  --check-auth                     只验证认证 cookie 能现签（不打印任何密钥）',
  '  --scenario conversation          真实会话的视口指标（滚动位置/行数/折叠/加载更早按钮）',
  '  --scenario plugins-card          打开侧栏「插件」页并断言某组合包的配置表单（配合 --bundle）',
  '  --eval "<表达式>"                在页面里求值并打印',
  '  --wait "<表达式>"                轮询直到表达式为真（--timeout 毫秒，默认 30000）',
  '  --poll "<表达式>"                周期采样（--seconds 总时长，--interval 间隔秒）',
  '  --script <file.mjs>              自定义场景脚本（default 导出 async ({ session, waitFor }) => …）',
  '  --click-text "<文案>"            按文案点击（配合 --wait-text 等待结果）',
  '  --wait-text "<文案>"             等待页面出现该文案',
  '  --no-navigate                    不导航（挂到已打开的页面上读数据，保留页面内状态）',
  '  --click <选择器>                 动作之前先点这个元素（如打开全屏浮层）',
  '  --screenshot <out.png>           动作之后截图（CDP Page.captureScreenshot）',
  '  --settle <毫秒>                  截图前的静置时间，默认 800（等动画/异步渲染）',
  '',
  '选项: --origin --port --profile --chrome --headful --keep-open --json --assert-no-errors --quiet',
].join('\n')

function print(value, asJson) {
  if (asJson) console.log(JSON.stringify(value, null, 2))
  else if (typeof value === 'string') console.log(value)
  else console.log(JSON.stringify(value, null, 2))
}

async function main() {
  const options = parseArgs(process.argv.slice(2))
  if (options.help || process.argv.length <= 2) {
    console.log(HELP)
    return 0
  }

  if (options.checkAuth) {
    const cookie = mintAuthCookie(options.origin)
    // 只报名字与长度，绝不输出值
    print(
      {
        authority: cookie.authority,
        cookieName: cookie.name,
        cookieValueLength: cookie.value.length,
        ok: cookie.value.startsWith('v1.') && cookie.value.split('.').length === 3,
      },
      options.json,
    )
    return 0
  }

  const session = await openApp({ ...options, navigate: options.noNavigate !== true })
  let exitCode = 0
  try {
    // 页面是异步渲染的：先等外壳就绪，避免 --eval 撞上 document.body === null
    if (options.waitForApp !== false) {
      try {
        await waitForApp(session, { timeoutMs: options.timeoutMs ?? 30_000 })
      } catch {
        /* 外壳没等到也让动作自己报错（例如故意的失败用例） */
      }
    }
    // 预步骤：先点开目标（全屏浮层不在初始 DOM 里，不点就没有可截的内容）
    if (options.click) {
      const hit = await session.eval(
        '(() => { const el = document.querySelector(' +
          JSON.stringify(options.click) +
          '); if (!el) return false; el.click(); return true })()',
      )
      if (hit !== true) console.error('--click 未命中: ' + options.click)
      await new Promise((r) => setTimeout(r, 400))
    }
    if (options.scenario === 'conversation') {
      print(await scenarioConversation(session, options), options.json)
    } else if (options.scenario === 'plugins-card') {
      if (!options.bundle) throw new Error('--scenario plugins-card 需要 --bundle <组合包名>')
      print(await scenarioPluginCard(session, options.bundle, options), options.json)
    } else if (options.script) {
      // 复杂场景：脚本拿到已连接的会话，自行组合 eval/waitFor
      const module = await import(pathToFileURL(path.resolve(options.script)).href)
      const run = module.default ?? module.run
      if (typeof run !== 'function') throw new Error('脚本必须 default 导出 async 函数')
      const result = await run({
        session,
        options,
        waitFor,
        evalInPage: (expr) => session.eval(expr),
      })
      if (result !== undefined) print(result, options.json)
    } else if (options.clickText) {
      const clicked = await session.eval(
        '(() => { const wanted = ' +
          JSON.stringify(options.clickText) +
          "; const nodes = [...document.querySelectorAll('button,a,[role=button],[role=menuitem],[role=option],[role=tab]')];" +
          " const exact = nodes.find((e) => (e.textContent || '').trim() === wanted);" +
          " const loose = nodes.find((e) => (e.textContent || '').includes(wanted));" +
          ' const target = exact || loose; if (!target) return false; target.click(); return true; })()',
      )
      if (options.waitText) {
        await waitFor(
          session,
          'document.body.innerText.includes(' + JSON.stringify(options.waitText) + ')',
          { timeoutMs: options.timeoutMs ?? 30_000 },
        )
      }
      print({ clicked, waitedFor: options.waitText ?? null }, options.json)
    } else if (options.waitText) {
      await waitFor(
        session,
        'document.body.innerText.includes(' + JSON.stringify(options.waitText) + ')',
        { timeoutMs: options.timeoutMs ?? 30_000 },
      )
      print({ found: true, text: options.waitText }, options.json)
    } else if (options.eval) {
      print(await session.eval(options.eval), options.json)
    } else if (options.wait) {
      print(await waitFor(session, options.wait, options), options.json)
    } else if (options.poll) {
      const seconds = options.seconds ?? 60
      const intervalMs = options.intervalMs ?? 5000
      const started = Date.now()
      for (;;) {
        const elapsed = Math.round((Date.now() - started) / 1000)
        const value = await session.eval(options.poll)
        console.log(
          String(elapsed).padStart(4) +
            's  ' +
            (typeof value === 'string' ? value : JSON.stringify(value)),
        )
        if ((Date.now() - started) / 1000 >= seconds) break
        await new Promise((resolve) => setTimeout(resolve, intervalMs))
      }
    } else if (!options.screenshot) {
      console.log(HELP)
    }

    // 后置步骤：截图（先静置，等动画与异步渲染落定）
    if (options.screenshot) {
      await new Promise((r) => setTimeout(r, options.settleMs ?? 800))
      const shot = await session.send('Page.captureScreenshot', { format: 'png' })
      const out = path.resolve(options.screenshot)
      const buf = Buffer.from(shot.data, 'base64')
      await writeFile(out, buf)
      console.log('screenshot: ' + out + ' (' + buf.length + ' bytes)')
    }

    if (!options.quiet) {
      const logs = session.interestingLogs()
      if (logs.length > 0) {
        console.log('--- 页面 console（错误与关心项）---')
        for (const entry of logs.slice(-20))
          console.log('  [' + entry.type + '] ' + entry.text.slice(0, 300))
      }
      if (session.pageErrors.length > 0) {
        console.log('--- 页面未捕获异常 ---')
        for (const error of session.pageErrors.slice(-10)) console.log('  ' + error.slice(0, 300))
      } else {
        console.log('--- 页面未捕获异常: 无 ---')
      }
      console.log('--- 会话视口（参考）---')
      const metrics = await session.eval(EXPR_CONVERSATION)
      console.log('  ' + JSON.stringify(metrics))
    }
    if (options.assertNoErrors && session.pageErrors.length > 0) exitCode = 1
  } finally {
    session.close({ killChrome: options.keepOpen !== true })
  }
  return exitCode
}

main().then(
  (code) => process.exit(code),
  (error) => {
    console.error('browser-probe: ' + (error?.stack ?? error))
    process.exit(1)
  },
)
