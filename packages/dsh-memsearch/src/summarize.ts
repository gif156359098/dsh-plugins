import { execFileSync, spawn } from 'node:child_process'
import { existsSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { SUMMARIZE_INPUT_CHARS, SUMMARIZE_TIMEOUT_MS } from './model.js'
import { readMemsearchConfigValue } from './search.js'
import { detectMemsearchCmd, pythonCmd } from './cli.js'

export type SummarizeMode = 'auto' | 'dsh-headless' | 'custom-llm'

export interface SummarizeOptions {
  agentName: string
  summarizeMode?: SummarizeMode
  summarizeProvider?: string
  summarizeModel?: string
  projectDir: string
}

export interface SummarizeLogger {
  warn?: (msg: string) => void
}

/**
 * 解析有效摘要后端：显式模式直接采用；auto 查 memsearch config
 * `plugins.dsh.summarize.provider`（有 provider 且 enabled !== false → custom-llm，
 * 否则 dsh-headless）。config 读取失败视为未配置并 warn，回退 dsh-headless。
 */
export function resolveSummarizeMode(
  memsearchCmd: string,
  opts: { summarizeMode?: SummarizeMode; summarizeProvider?: string; summarizeModel?: string },
  _config: Record<string, unknown>,
  logger?: SummarizeLogger,
): { mode: 'dsh-headless' | 'custom-llm'; provider?: string; model?: string } {
  if (opts.summarizeMode === 'custom-llm' || opts.summarizeMode === 'dsh-headless') {
    return {
      mode: opts.summarizeMode,
      provider: opts.summarizeProvider,
      model: opts.summarizeModel,
    }
  }
  if (opts.summarizeMode !== undefined && opts.summarizeMode !== 'auto') {
    logger?.warn?.(`[memsearch] unknown summarizeMode '${opts.summarizeMode}'; treating as auto`)
  }
  const provider = readMemsearchConfigValue(memsearchCmd, 'plugins.dsh.summarize.provider')
  if (!provider.ok) {
    logger?.warn?.(
      '[memsearch] could not read [plugins.dsh.summarize] provider from memsearch config; using dsh-headless',
    )
    return { mode: 'dsh-headless', provider: opts.summarizeProvider, model: opts.summarizeModel }
  }
  if (provider.value) {
    const model = readMemsearchConfigValue(memsearchCmd, 'plugins.dsh.summarize.model')
    const enabled = readMemsearchConfigValue(memsearchCmd, 'plugins.dsh.summarize.enabled')
    if (enabled.ok && (enabled.value === null || enabled.value === 'true')) {
      return {
        mode: 'custom-llm',
        provider: provider.value,
        model: model.ok ? model.value || '' : '',
      }
    }
  }
  return { mode: 'dsh-headless', provider: opts.summarizeProvider, model: opts.summarizeModel }
}

/**
 * Windows where.exe 匹配行 → 可直接 spawn 的 argv。
 * 绝不返回 ['cmd', '/c', ...]：cmd.exe 命令行有 8191 字符限制，且对换行/引号的
 * 解析与 CreateProcess 不同，含换行的长 task（transcript）会被截断/错乱。
 * npm/pnpm 的 .cmd shim 是 cmd-shim 格式（转发到 node <js>），直接解析 shim
 * 提取 node 目标即可完整传参（CreateProcess 限制 32767，transcript ≤ 6000）。
 */
export function pickWindowsCmdPath(
  matches: string[],
  exists: (p: string) => boolean = existsSync,
  readFile: (p: string) => string = (p) => readFileSync(p, 'utf-8'),
): string[] | null {
  // 1. .exe 直接 spawn（无 shim 问题）
  for (const p of matches) {
    if (/\.exe$/i.test(p)) return [p]
  }
  // 2. .cmd/.bat shim → 解析 node 目标
  for (const p of matches) {
    if (!/\.(cmd|bat)$/i.test(p)) continue
    const argv = shimToNodeArgv(p, exists, readFile)
    if (argv) return argv
  }
  // 3. 无扩展名 shim（npm bash shim）：补全同目录 .cmd/.exe
  for (const p of matches) {
    if (/\.[a-z0-9]+$/i.test(p)) continue
    const cmdPath = p + '.cmd'
    if (exists(cmdPath)) {
      const argv = shimToNodeArgv(cmdPath, exists, readFile)
      if (argv) return argv
    }
    const exePath = p + '.exe'
    if (exists(exePath)) return [exePath]
  }
  return null
}

/**
 * 解析 cmd-shim（npm/pnpm 生成的 .cmd，末行形如
 * `"%_prog%"  "%dp0%\node_modules\@deepseek-ai\dsh\lib\bin.js" %*`）
 * → ['node', <目标 js 绝对路径>]。node 优先 shim 同目录 node.exe，否则 PATH。
 */
function shimToNodeArgv(
  shimPath: string,
  exists: (p: string) => boolean,
  readFile: (p: string) => string,
): string[] | null {
  let content: string
  try {
    content = readFile(shimPath)
  } catch {
    return null
  }
  const m = content.match(/"%dp0%\\([^"]+\.js)"/)
  if (!m) return null
  const dir = dirname(shimPath)
  const node = exists(join(dir, 'node.exe')) ? join(dir, 'node.exe') : 'node'
  return [node, join(dir, m[1])]
}

/**
 * 解析 dsh CLI 命令（argv 数组）：PATH → DSH_CLI → pnpm 全局 bin。
 * Windows：where.exe 按 PATH+PATHEXT 解析；.cmd shim 解析为 node 直启
 * （绕过 cmd.exe 8191 字符限制与换行/引号解析差异）。
 */
export function detectDshCmd(): string[] | null {
  if (process.platform === 'win32') {
    try {
      const out = execFileSync('where.exe', ['dsh'], {
        encoding: 'utf-8',
        stdio: ['ignore', 'pipe', 'ignore'],
      })
      const picked = pickWindowsCmdPath(
        out
          .split(/\r?\n/)
          .map((line) => line.trim())
          .filter(Boolean),
      )
      if (picked) return picked
    } catch {
      /* 不在 PATH */
    }
    const fromEnv = process.env.DSH_CLI
    if (fromEnv) return fromEnv.split(/\s+/).filter(Boolean)
    const pnpmBin = join(process.env.LOCALAPPDATA || '', 'pnpm')
    const dshCmdPath = join(pnpmBin, 'dsh.cmd')
    if (existsSync(dshCmdPath)) {
      const argv = shimToNodeArgv(dshCmdPath, existsSync, (p) => readFileSync(p, 'utf-8'))
      if (argv) return argv
    }
    return null
  }
  // POSIX：PATH 试错 → DSH_CLI → pnpm 全局 bin
  const onPath = (): boolean => {
    try {
      execFileSync('dsh', ['--version'], { timeout: 5000, stdio: 'pipe' })
      return true
    } catch {
      return false
    }
  }
  if (onPath()) return ['dsh']
  const fromEnv = process.env.DSH_CLI
  if (fromEnv) return fromEnv.split(/\s+/).filter(Boolean)
  const home = process.env.HOME || ''
  const pnpmBin = join(home, '.local', 'share', 'pnpm')
  if (existsSync(join(pnpmBin, 'dsh'))) return [join(pnpmBin, 'dsh')]
  return null
}

/** 摘要请求的 transcript 上限：比 capture 更短，控制低命中子代理请求体积。 */
export function trimForSummary(render: string): string {
  return render.slice(0, SUMMARIZE_INPUT_CHARS)
}

/** custom-llm 后端：单次 python3 summarize.py（stdin 传 transcript）。 */
function summarizeCustomLlm(
  opts: SummarizeOptions,
  pluginDir: string,
  render: string,
): Promise<string> {
  return new Promise((resolve, reject) => {
    const args = [
      join(pluginDir, 'scripts', 'summarize.py'),
      '--agent-name',
      opts.agentName,
      '--project-dir',
      opts.projectDir,
    ]
    if (opts.summarizeProvider) args.push('--provider', opts.summarizeProvider)
    if (opts.summarizeModel) args.push('--model', opts.summarizeModel)
    const child = spawn(pythonCmd(), args, { cwd: opts.projectDir })
    let stdout = ''
    let stderr = ''
    child.stdout.on('data', (data) => {
      stdout += data
    })
    child.stderr.on('data', (data) => {
      stderr += data
    })
    child.on('error', reject)
    child.on('close', (code) => {
      if (code === 0) resolve(stdout.trim() || '')
      else reject(new Error(stderr.trim() || `summarize.py exited with status ${code}`))
    })
    // spawn 失败（如 ENOENT）后 stdin 管道已销毁，写入会触发 'error'；忽略写入错误即可。
    child.stdin.on('error', () => {
      /* 子进程已退出，忽略写入错误 */
    })
    child.stdin.write(trimForSummary(render))
    child.stdin.end()
    const timer = setTimeout(() => {
      try {
        child.kill('SIGKILL')
      } catch {
        /* 已退出 */
      }
      reject(new Error('summarization timed out'))
    }, SUMMARIZE_TIMEOUT_MS)
    timer.unref?.()
  })
}

/**
 * 渲染 headless 隔离 patch overlay 的 fallback（模板缺失时兜底）：只覆盖
 * `session-persistence-jsonl` 的 root 到一次性临时目录，保证会话不污染共享
 * store（功能不失效），但不做工具/上下文瘦身。root 为 JSON.stringify 双引号
 * 形式（JSON 是 YAML 子集，Windows 反斜杠路径安全）。
 */
function renderHeadlessSessionRootPatchFallback(root: string): string {
  return `- id: session-persistence-jsonl
  config:
    root: ${JSON.stringify(root)}
`
}

/**
 * 加载 headless 摘要子 agent 的瘦身 patch overlay：模板
 * `prompts/headless-slim.patch.yml`（禁用工具/标题/技能/MCP 等非必要插件，
 * 清空 systemPrompt 注入内容）+ root 占位符替换。`dsh --profile headless`
 * 与 `dsh web` 默认共享 `$DSH_HOME/sessions`，headless runner 每次都会创建
 * `session-<uuid>` 并 flush，不隔离的话每次摘要都会在 Web 会话列表（未分组
 * 工作区）留下垃圾会话；完整 agent 注入（system prompt/工具/标题 LLM 调用）
 * 对纯摘要任务全是浪费。模板缺失时回退到仅 root 隔离。
 */
export function loadHeadlessSlimPatch(pluginDir: string, root: string): string {
  try {
    return readFileSync(join(pluginDir, 'prompts', 'headless-slim.patch.yml'), 'utf-8').replace(
      '__SESSION_ROOT__',
      JSON.stringify(root),
    )
  } catch {
    return renderHeadlessSessionRootPatchFallback(root)
  }
}

/** dsh-headless 后端：一次性 `dsh --profile headless` 子 agent（递归防护 env）。
 * 经瘦身 `--patch` overlay：摘要会话持久化 root 隔离到一次性临时目录（防污染
 * Web 会话列表），并禁用工具/标题/技能等非必要插件（纯摘要只需指令+转写），
 * 进程退出后递归清理临时目录。 */
function summarizeHeadless(
  opts: SummarizeOptions,
  pluginDir: string,
  render: string,
): Promise<string> {
  return new Promise((resolve, reject) => {
    const dshCmd = detectDshCmd()
    if (!dshCmd) {
      reject(
        new Error(
          'dsh CLI not found; set DSH_CLI or install dsh on PATH for summarizeMode=dsh-headless',
        ),
      )
      return
    }
    // 一次性隔离目录 + 瘦身 patch overlay；任何分支退出都要清理。
    let tmpDir: string
    let patchFile: string
    try {
      tmpDir = mkdtempSync(join(tmpdir(), 'dsh-memsearch-summarize-'))
      patchFile = join(tmpDir, 'patch.yml')
      writeFileSync(patchFile, loadHeadlessSlimPatch(pluginDir, tmpDir))
    } catch (error) {
      reject(
        new Error(
          `failed to prepare headless session isolation: ${String((error as Error).message)}`,
        ),
      )
      return
    }
    let cleaned = false
    const cleanup = (): void => {
      if (cleaned) return
      cleaned = true
      rm(tmpDir, { recursive: true, force: true }).catch(() => {
        /* 清理失败不阻断摘要结果 */
      })
    }
    const promptFile = join(pluginDir, 'prompts', 'summarize.txt')
    let systemPrompt: string
    try {
      systemPrompt = readFileSync(promptFile, 'utf-8').replaceAll('{{AGENT_NAME}}', opts.agentName)
    } catch {
      systemPrompt =
        'You are a third-person note-taker for {{AGENT_NAME}}. Record the following transcript as 2-10 bullet points in the same language as the [User] text. Output ONLY bullet points.'.replaceAll(
          '{{AGENT_NAME}}',
          opts.agentName,
        )
    }
    const task = `${systemPrompt}\n\nTranscript:\n${trimForSummary(render)}`
    const args = ['--profile', 'headless', '--patch', patchFile, task]
    const child = spawn(dshCmd[0], [...dshCmd.slice(1), ...args], {
      cwd: opts.projectDir,
      env: { ...process.env, MEMSEARCH_DSH_SUMMARIZE: '1' },
    })
    let stdout = ''
    let stderr = ''
    child.stdout.on('data', (data) => {
      stdout += data
    })
    child.stderr.on('data', (data) => {
      stderr += data
    })
    child.on('error', (error) => {
      cleanup()
      reject(error)
    })
    child.on('close', (code) => {
      cleanup()
      if (code === 0) resolve(stdout.trim() || '')
      else reject(new Error(stderr.trim() || `dsh headless summarize exited with status ${code}`))
    })
    // spawn 失败后 stdin 管道已销毁，写入会触发 'error'；忽略写入错误即可。
    child.stdin.on('error', () => {
      /* 子进程已退出，忽略写入错误 */
    })
    const timer = setTimeout(() => {
      try {
        child.kill('SIGKILL')
      } catch {
        /* 已退出 */
      }
      reject(new Error('dsh headless summarization timed out'))
    }, SUMMARIZE_TIMEOUT_MS)
    timer.unref?.()
  })
}

/**
 * 按配置后端摘要一轮 turn。未显式指定模式时自动解析（auto → config 驱动）。
 * 失败抛错（调用方写 unavailable note）；无自动后端降级。
 */
export async function summarizeTurn(
  ctx: SummarizeLogger,
  opts: SummarizeOptions,
  pluginDir: string,
  render: string,
): Promise<string | null> {
  let { summarizeMode, summarizeProvider, summarizeModel } = opts
  if (summarizeMode !== 'custom-llm' && summarizeMode !== 'dsh-headless') {
    const resolved = resolveSummarizeMode(
      detectMemsearchCmd(),
      { summarizeMode, summarizeProvider, summarizeModel },
      {},
      ctx,
    )
    summarizeMode = resolved.mode
    summarizeProvider = resolved.provider || summarizeProvider
    summarizeModel = resolved.model || summarizeModel
  }
  if (summarizeMode === 'custom-llm') {
    return await summarizeCustomLlm(
      { ...opts, summarizeMode, summarizeProvider, summarizeModel },
      pluginDir,
      render,
    )
  }
  return await summarizeHeadless(
    { ...opts, summarizeMode, summarizeProvider, summarizeModel },
    pluginDir,
    render,
  )
}
