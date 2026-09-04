import { execFileSync, spawn } from 'node:child_process'
import { existsSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { MAX_SUMMARIZE_ATTEMPTS, SUMMARIZE_INPUT_CHARS, SUMMARIZE_TIMEOUT_MS } from './model.js'
import { pythonCmd } from './cli.js'
import type { SummarizeMode } from './model.js'

export type { SummarizeMode }

export interface SummarizeOptions {
  agentName: string
  summarizeMode?: SummarizeMode
  summarizeProvider?: string
  summarizeModel?: string
  /**
   * dsh-model 直连时传给 llm.stream 的推理档位 id（必须是所选模型元数据声明的
   * efforts 之一）；空/缺省 = 不传参（跟随模型/adapter 默认）。
   * 仅 dsh-model 直连路径生效，其余模式忽略。
   */
  summarizeReasoningEffort?: string
  /** dsh-model 摘要 LLM 调用总尝试次数（含首次，1~10）；缺省 MAX_SUMMARIZE_ATTEMPTS。 */
  summarizeMaxAttempts?: number
  /**
   * 进程内直连的 llm 服务最小接口（dsh-model 后端用；由 host 注入 ctx.llm，
   * duck-typed，测试可注入 fake 流）。
   */
  llm?: LlmLike | null
  projectDir: string
}

/**
 * 进程内直连所需的最小 llm 接口：stream 用于摘要调用（dsh-model 后端），
 * listProviders/listModels 用于设置中心枚举已配置模型（models 路由）。
 * 结构与 @deepseek-ai/dsh-llm 的 LlmRuntime 对齐，duck-typed 便于测试注入。
 */
export interface LlmProviderLike {
  id: string
  name: string
}
export interface LlmModelLike {
  provider: string
  id: string
  name: string
}
export interface LlmLike {
  stream(options: {
    provider: string
    model: string
    /** 显式推理档位（模型元数据声明的 efforts 之一）；不传 = 跟随模型/adapter 默认。 */
    reasoningEffort?: string
    system?: string
    messages: unknown[]
    signal?: AbortSignal
  }): AsyncIterable<{ type: string; text?: string; [key: string]: unknown }>
  listProviders?(): LlmProviderLike[]
  listModels?(provider: string): Promise<readonly LlmModelLike[]>
  /**
   * 解析模型能力元数据（对齐 LlmRuntime.resolveModelInfo 的 reasoning 面）；
   * 缺失表示该模型无档位能力声明（openai-completions 类适配器常见），
   * 此时调用方不得传任何档位（dsh-llm 硬校验会抛 UNSUPPORTED_REASONING_EFFORT）。
   */
  resolveModelInfo?(
    provider: string,
    model: string,
  ): Promise<{
    reasoning?: {
      efforts: readonly { id: string; name: string; description?: string }[]
      defaultEffort?: string
    }
  } | null>
}

export interface SummarizeLogger {
  warn?: (msg: string) => void
}

/**
 * 解析有效摘要后端：显式模式直接采用；缺省/未知按 dsh-default 兜底。
 * 旧值（auto / dsh-headless / custom-llm）由 normalizeSummarizeMode 归一化。
 */
export function resolveSummarizeMode(
  opts: {
    summarizeMode?: SummarizeMode
    summarizeProvider?: string
    summarizeModel?: string
  },
  logger?: SummarizeLogger,
): { mode: SummarizeMode; provider?: string; model?: string } {
  const mode = opts.summarizeMode ?? 'dsh-default'
  if (mode === 'dsh-model') {
    if (!opts.summarizeProvider || !opts.summarizeModel) {
      logger?.warn?.(
        '[memsearch] summarizeMode=dsh-model requires provider and model; falling back to dsh-default',
      )
      return { mode: 'dsh-default' }
    }
    return { mode, provider: opts.summarizeProvider, model: opts.summarizeModel }
  }
  return { mode, provider: opts.summarizeProvider, model: opts.summarizeModel }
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

/** memsearch-local 后端：单次 python3 summarize.py（stdin 传 transcript）。 */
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

/** dsh-default 后端：一次性 `dsh --profile headless` 子 agent（递归防护 env）。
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
    const systemPrompt = loadSummarizePrompt(pluginDir, opts.agentName)
    const task = `${systemPrompt}${languageDirective(detectUserLanguage(render))}\n\nTranscript:\n${trimForSummary(render)}`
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
 * 摘要 LLM 调用失败（dsh-model 后端内部错误形态）：
 * 携带 dsh-llm 稳定错误码（如 RATE_LIMIT/TRANSPORT 等）与 provider 建议的
 * 重试延迟，供有限重试判定使用；无码时按消息启发式（见 isRetryableSummarizeFailure）。
 */
class SummarizeLlmError extends Error {
  constructor(
    message: string,
    readonly code?: string,
    readonly providerRetryAfterMs?: number,
  ) {
    super(message)
    this.name = 'SummarizeLlmError'
  }
}

/** 与 dsh-llm retry-policy 默认重试集合一致的可重试错误码。 */
const RETRYABLE_SUMMARIZE_CODES = new Set([
  'EMPTY_RESPONSE',
  'RATE_LIMIT',
  'SERVER',
  'TIMEOUT',
  'TRANSPORT',
])

/** 无结构化错误码时按消息启发式判定瞬态错误（限速/服务端/超时/网络）。 */
function isTransientSummarizeMessage(message: string): boolean {
  return (
    /\b429\b|rate.?limit|too many requests/i.test(message) ||
    /\b5\d\d\b/.test(message) ||
    /\btime(?:d)?\s*out\b|timeout/i.test(message) ||
    /\b(?:network|connection|socket|fetch)\b|\bECONN[A-Z]+\b|premature close|terminated|other side closed|did not get a response|closed unexpectedly/i.test(
      message,
    )
  )
}

/** 摘要失败是否值得有限重试（瞬态可重试；AUTH/QUOTA/CONTEXT_WINDOW 等不重试）。 */
export function isRetryableSummarizeFailure(error: unknown): boolean {
  if (error instanceof SummarizeLlmError) {
    if (error.code !== undefined) return RETRYABLE_SUMMARIZE_CODES.has(error.code)
    return isTransientSummarizeMessage(error.message)
  }
  if (error instanceof Error) return isTransientSummarizeMessage(error.message)
  return false
}

function summarizeFailureCode(error: unknown): string | undefined {
  return error instanceof SummarizeLlmError ? error.code : undefined
}

function summarizeFailureRetryAfter(error: unknown): number | undefined {
  return error instanceof SummarizeLlmError ? error.providerRetryAfterMs : undefined
}

/** 本地指数退避封顶（对齐 DSH RetryPolicy 默认 maxDelayMs=10000）。 */
const MAX_RETRY_DELAY_MS = 10000

/**
 * 有限重试的等待：优先 provider 建议延迟（尊重服务端限速建议，如免费 API
 * 的 429 retryAfter），否则指数退避 500ms*2^n（带 0~25% 抖动，封顶 10s）。
 */
function summarizeRetryDelay(error: unknown, attempt: number): number {
  const server = summarizeFailureRetryAfter(error)
  if (server !== undefined && Number.isFinite(server) && server > 0) return server
  return Math.min(500 * 2 ** (attempt - 1) * (1 - Math.random() * 0.25), MAX_RETRY_DELAY_MS)
}

/**
 * dsh-model 后端：进程内直连 DSH LLM 服务（ctx.llm.stream），复用
 * summarize.txt 提示词模板。不再起子 agent——apiKey/baseURL/推理档位
 * 全部继承 DSH 官方 provider 配置（llm-deepseek / llm-pi-ai 等）。
 *
 * 推理档位：默认不传（跟随模型/adapter 默认——无档位能力声明的模型传任何
 * 档位都会触发 dsh-llm 硬校验抛 UNSUPPORTED_REASONING_EFFORT）；仅当配置了
 * summarizeReasoningEffort（值来自设置中心读取的所选模型元数据 efforts）时
 * 显式传递。
 *
 * 有限重试：DSH 的 llm-retry 只是在 agent/request-error 上对 agent 循环内
 * 请求生效，本文路径（agent 外直连 stream）享受不到，因此对瞬态失败
 * （RATE_LIMIT/SERVER/TIMEOUT/TRANSPORT/EMPTY_RESPONSE，或消息启发式命中
 * 限速/网络）自行退避重试最多 summarizeMaxAttempts 次（缺省 3，含首次）；
 * 每次尝试有完整 SUMMARIZE_TIMEOUT_MS 预算，退避优先 provider 建议、
 * 否则指数退避封顶 10s；不再设全局预算——限速场景 provider 建议常 ≥10s，
 * 全局 30s 预算会让「调大重试次数」形同虚设。AUTH/QUOTA/CONTEXT_WINDOW 等
 * 非瞬态错误立即失败。最终错误消息带 provider/model 与尝试次数
 * （调用方写 unavailable note）。
 */
function summarizeDshModel(
  opts: SummarizeOptions,
  pluginDir: string,
  render: string,
): Promise<string> {
  const llm = opts.llm
  if (!llm || !opts.summarizeProvider || !opts.summarizeModel) {
    return Promise.reject(
      new Error(
        'dsh-model backend unavailable: llm service or provider/model not configured; ' +
          'fall back to dsh-default or configure a model in Settings → Models',
      ),
    )
  }
  const provider = opts.summarizeProvider as string
  const model = opts.summarizeModel as string
  const systemPrompt =
    loadSummarizePrompt(pluginDir, opts.agentName) + languageDirective(detectUserLanguage(render))
  const transcript = trimForSummary(render)
  // 总尝试次数（含首次，1~10）：配置中心范围约束 + 运行期兜底钳制。
  const maxAttempts = Math.max(
    1,
    Math.min(10, Math.round(opts.summarizeMaxAttempts ?? MAX_SUMMARIZE_ATTEMPTS)),
  )
  const reasoningEffort = opts.summarizeReasoningEffort?.trim() || ''

  /** 单次尝试：完整 SUMMARIZE_TIMEOUT_MS 预算内超时；失败抛 SummarizeLlmError（含稳定错误码）。 */
  const attempt = async (): Promise<string> => {
    const controller = new AbortController()
    const timer = setTimeout(() => controller.abort(), SUMMARIZE_TIMEOUT_MS)
    timer.unref?.()
    try {
      const chunks: string[] = []
      try {
        // 仅当配置了档位（且来自所选模型声明的 efforts）才显式传递；空串/缺省
        // 不传——无档位能力声明的模型（openai-completions 等）传任何档位都会
        // 触发 dsh-llm 硬校验抛 UNSUPPORTED_REASONING_EFFORT。
        for await (const chunk of llm.stream({
          provider,
          model,
          ...(reasoningEffort ? { reasoningEffort } : {}),
          system: systemPrompt,
          messages: [
            {
              id: `memsearch-summarize-${Date.now()}`,
              role: 'user',
              content: [{ type: 'text', text: transcript }],
            },
          ],
          signal: controller.signal,
        })) {
          if (chunk.type === 'text-delta' && typeof chunk.text === 'string') {
            chunks.push(chunk.text)
          }
          // 终止 finish：error/aborted 视为失败（failure 携带稳定错误码与消息）。
          if (chunk.type === 'finish') {
            const reason = chunk.reason as {
              kind?: string
              failure?: { message?: string; code?: string; providerRetryAfterMs?: number }
            }
            if (reason?.kind === 'error' || reason?.kind === 'aborted') {
              throw new SummarizeLlmError(
                reason.failure?.message || `dsh model stream ${reason.kind}`,
                reason.failure?.code,
                reason.failure?.providerRetryAfterMs,
              )
            }
          }
        }
        return chunks.join('').trim()
      } catch (error) {
        // 迭代中抛出的错误（网络/超时等）也归一为带码失败形态；LlmError 的
        // code（如 TRANSPORT / RATE_LIMIT）透传供瞬态重试判定使用，
        // 无码时保持消息启发式。
        const e = error instanceof Error ? error : new Error(String(error))
        if (error instanceof SummarizeLlmError) throw error
        const rawCode = (error as { code?: unknown } | null | undefined)?.code
        const code = typeof rawCode === 'string' ? rawCode : undefined
        throw new SummarizeLlmError(e.message, code)
      }
    } finally {
      clearTimeout(timer)
    }
  }

  const sleep = (ms: number): Promise<void> =>
    new Promise((resolve) => {
      const t = setTimeout(resolve, ms)
      t.unref?.()
    })

  const fail = (error: unknown, attempts: number): SummarizeLlmError => {
    const detail =
      error instanceof SummarizeLlmError || error instanceof Error ? error.message : String(error)
    return new SummarizeLlmError(
      `summarize ${provider}/${model} failed after ${attempts} attempt(s): ${detail}`,
      summarizeFailureCode(error),
      summarizeFailureRetryAfter(error),
    )
  }

  return (async () => {
    let lastError: unknown
    for (let attemptNo = 1; attemptNo <= maxAttempts; attemptNo++) {
      try {
        return await attempt()
      } catch (error) {
        lastError = error
        if (attemptNo >= maxAttempts || !isRetryableSummarizeFailure(error)) {
          throw fail(error, attemptNo)
        }
        // 退避优先 provider 建议（免费 API 限速常给 ≥10s 的建议）；无建议时
        // 本地指数退避（封顶 10s）。不再受全局预算约束。
        await sleep(summarizeRetryDelay(error, attemptNo))
      }
    }
    throw fail(lastError, maxAttempts)
  })()
}

/** 加载摘要系统提示词模板（prompts/summarize.txt；缺失时用内联兜底）。 */
function loadSummarizePrompt(pluginDir: string, agentName: string): string {
  const promptFile = join(pluginDir, 'prompts', 'summarize.txt')
  try {
    return readFileSync(promptFile, 'utf-8').replaceAll('{{AGENT_NAME}}', agentName)
  } catch {
    return 'You are a third-person note-taker for {{AGENT_NAME}}. Record the following transcript as 2-10 bullet points in the same language as the [User] text. Output ONLY bullet points. Do NOT show your reasoning/thinking process in the output.'.replaceAll(
      '{{AGENT_NAME}}',
      agentName,
    )
  }
}

export type UserLanguage = 'zh' | 'en' | 'other'

/**
 * 检测 transcript 中 [User] 文本的主导语言：CJK 字符 ≥ 拉丁字母一半 → zh。
 * 部分第三方托管模型（如 AMD GPU Cloud 的 DeepSeek 系列）对模板里
 * 「跟随 [User] 语言」这类软规则遵循不佳、默认英文输出，需代码显式判定
 * 后注入硬性指令（见 languageDirective）。
 */
export function detectUserLanguage(render: string): UserLanguage {
  const userText = render
    .split('\n')
    .filter((line) => line.startsWith('[User]'))
    .map((line) => line.replace(/^\[User\][:：]?\s*/, ''))
    .join('\n')
  if (!userText.trim()) return 'other'
  const han = (userText.match(/\p{Script=Han}/gu) ?? []).length
  const latin = (userText.match(/[A-Za-z]/g) ?? []).length
  if (han > 0 && han >= latin * 0.5) return 'zh'
  if (latin > 0) return 'en'
  return 'other'
}

/** 按检测到的用户语言生成硬性语言指令；other 返回空串（交给模型判断）。 */
export function languageDirective(lang: UserLanguage): string {
  if (lang === 'zh') {
    return (
      '\n\nIMPORTANT: the [User] text is in Simplified Chinese. ' +
      'You MUST write every bullet point in Simplified Chinese, matching the ' +
      "user's language. Never write in English or any other language."
    )
  }
  if (lang === 'en') {
    return (
      '\n\nIMPORTANT: the [User] text is in English. ' +
      'You MUST write every bullet point in English.'
    )
  }
  return ''
}

/**
 * 按配置后端摘要一轮 turn。未显式指定模式时按 dsh-default 兜底。
 * 失败抛错（调用方写 unavailable note）；无自动后端降级。
 */
export async function summarizeTurn(
  ctx: SummarizeLogger,
  opts: SummarizeOptions,
  pluginDir: string,
  render: string,
): Promise<string | null> {
  const { summarizeMode, summarizeProvider, summarizeModel, llm } = opts
  const resolved = resolveSummarizeMode({ summarizeMode, summarizeProvider, summarizeModel }, ctx)
  const mode = resolved.mode
  if (mode === 'memsearch-local') {
    return await summarizeCustomLlm(
      { ...opts, summarizeMode, summarizeProvider, summarizeModel },
      pluginDir,
      render,
    )
  }
  if (mode === 'dsh-model') {
    return await summarizeDshModel(
      {
        ...opts,
        summarizeMode,
        summarizeProvider: resolved.provider,
        summarizeModel: resolved.model,
        llm,
      },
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
