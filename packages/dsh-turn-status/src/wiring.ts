import { createUserMessage, type GenerateOptions, type StreamChunk } from '@deepseek-ai/dsh-llm'
import { resolveDshHome } from '@deepseek-ai/dsh-home-paths'
import { randomUUID } from 'node:crypto'
import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import {
  mcpSearch,
  preselectSearchSource,
  probeMcpTools,
  probeRouterSearchSource,
  SourceCache,
  type McpFetchDeps,
  type SearchSource as McpSearchSource,
} from '@gif156359098/dsh-search-lib'
import {
  collectText,
  completePhrases,
  queryForLocale,
  SEARCH_MAX_RESULTS,
  type GenerateError,
  type GenerateErrorCode,
  type GenerateOutcome,
  type GenerateRoutes,
} from './generate.js'
import { AGENT_FALLBACK_TIMEOUT_MS, generateViaAgent, lastAssistantText } from './agent-fallback.js'

interface WebLike {
  search(req: {
    query: string
    maxResults?: number
  }): Promise<{ sources: readonly { url: string; title?: string; snippet?: string }[] }>
}

interface LlmLike {
  stream(options: GenerateOptions): AsyncIterable<StreamChunk>
  /**
   * 官方 LlmRuntime.resolveModelInfo（可选扩展）：查这一条 provider/model
   * 实际支持的 reasoning efforts。旧宿主没有该方法时按旧行为传 off。
   */
  resolveModelInfo?(
    provider: string,
    model: string,
    signal?: AbortSignal,
  ): Promise<{ reasoning?: { efforts?: readonly { id: string }[] } }>
}

/** DSH 默认模型选择（ctx.agentDefaultModel.currentSelection 的窄化面）。 */
interface DefaultModelLike {
  currentSelection(): { provider: string; model: string; reasoningEffort?: string }
}

/** 后台 agent（ctx.agents）的窄化面：只用到 create/followup/whenIdle/session。 */
interface AgentLike {
  followup(message: unknown): void
  whenIdle(): Promise<void>
  session: { snapshotEvents(): readonly unknown[] }
  /** 超时兜底：停掉当前轮次（旧宿主可能没有该方法，调用方需要判空）。 */
  cancel?(cause?: unknown): void
}

interface AgentHandleLike {
  agent: AgentLike
  dispose(): Promise<void>
}

interface AgentsLike {
  create(options: {
    sessionId: string
    meta?: { cwd?: string }
    agentOptions?: Record<string, unknown>
  }): Promise<AgentHandleLike>
}

/** Build a typed error for a missing host service. */
function serviceError(code: GenerateErrorCode, message: string): GenerateError {
  return { code, message }
}

/** Promise 超时包装：超时先调 onTimeout（停掉 agent 轮次）再 reject。 */
function withTimeout<T>(promise: Promise<T>, ms: number, onTimeout?: () => void): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const timer = setTimeout(() => {
      try {
        onTimeout?.()
      } catch {
        // 取消失败不影响超时结论
      }
      reject(new Error('agent fallback timed out after ' + ms + 'ms'))
    }, ms)
    promise.then(
      (value) => {
        clearTimeout(timer)
        resolve(value)
      },
      (err) => {
        clearTimeout(timer)
        reject(err)
      },
    )
  })
}

/**
 * 起一个后台 agent 会话、把提示词投进去、等它跑完，返回它最后一条 assistant 文本。
 * 会话用完即 dispose（停 loop、注销、删 session），不留在用户的会话列表里。
 */
async function runBackgroundAgent(
  agents: AgentsLike,
  prompt: string,
  agentOptions: Record<string, unknown>,
): Promise<string> {
  const handle = await agents.create({
    sessionId: randomUUID(),
    meta: { cwd: process.cwd() },
    agentOptions,
  })
  try {
    handle.agent.followup(
      createUserMessage({
        content: [{ type: 'text', text: prompt }],
        source: { kind: 'user' },
      }),
    )
    await withTimeout(handle.agent.whenIdle(), AGENT_FALLBACK_TIMEOUT_MS, () => {
      handle.agent.cancel?.()
    })
    return lastAssistantText(handle.agent.session.snapshotEvents())
  } finally {
    await handle.dispose().catch(() => {})
  }
}

/** MCP fetch 依赖（全局 fetch；超时/上限默认，测试可注入）。 */
function mcpDeps(): McpFetchDeps {
  return {
    fetch: async (url, init) => {
      const response = await fetch(url, init)
      return {
        status: response.status,
        headers: response.headers,
        body: response.body as AsyncIterable<Uint8Array> | null,
      }
    },
    timeoutMs: 15_000,
    maxBytes: 2 * 1024 * 1024,
  }
}

/**
 * 读取所有可能承载 MCP 配置的 patch 层：
 *  - `$DSH_HOME/cordis.patch.yml`（machine 层）
 *  - `$DSH_HOME/profiles/<name>/cordis.patch.yml`（**实际生效的那一层**：桌面/CLI
 *    安装的 MCP 服务器（magpie 等）都写在各 profile 的 patch 里）
 *
 * 只读 machine 层是历史实现，会因为「MCP 都在 profile 层」而永远探测不到，
 * 静默回退到官方 ctx.web（2026-11-30：用户环境 DEEPSEEK_API_KEY 失效 ⇒
 * AI 生成固定 401）。profiles 目录不存在（旧布局）时只读 machine 层。
 */
export function readPatchTexts(home: string = resolveDshHome()): Array<string | null> {
  const paths: string[] = [join(home, 'cordis.patch.yml')]
  try {
    for (const entry of readdirSync(join(home, 'profiles'), { withFileTypes: true })) {
      if (entry.isDirectory()) paths.push(join(home, 'profiles', entry.name, 'cordis.patch.yml'))
    }
  } catch {
    // 没有 profiles 目录 → 只用 machine 层
  }
  return paths.map((path) => {
    try {
      return readFileSync(path, 'utf8')
    } catch {
      return null
    }
  })
}

/**
 * 生成侧努力度：优先 off（最快），模型没声明 off 就取它支持的最低档
 * （{@link LlmModelReasoningInfo.efforts} 按从小到大排列）；一个档都不支持
 * → undefined（不传，让 provider 用自己的默认）。
 *
 * 2026-11-30 真机事故：代码原来无条件传 `reasoningEffort: 'off'`，而
 * magpie 的 `raccoon/sn-deepseek-v4-1-flash-1017` 只声明 minimal…max
 * ⇒ 生成固定报 `UNSUPPORTED_REASONING_EFFORT`（搜索已通、卡在模型参数）。
 * 旧宿主没有 resolveModelInfo 时仍返回 off（配 complete 的降级重试兜底）。
 */
async function pickReasoningEffort(
  llm: LlmLike,
  provider: string,
  model: string,
): Promise<GenerateOptions['reasoningEffort'] | undefined> {
  if (typeof llm.resolveModelInfo !== 'function') {
    return 'off' as GenerateOptions['reasoningEffort']
  }
  try {
    const info = await llm.resolveModelInfo(provider, model)
    const efforts = info.reasoning?.efforts ?? []
    const off = efforts.find((effort) => String(effort.id) === 'off')
    if (off !== undefined) return off.id as GenerateOptions['reasoningEffort']
    if (efforts.length > 0) return efforts[0].id as GenerateOptions['reasoningEffort']
    return undefined
  } catch {
    // 能力查询失败（provider 未注册/旧适配器）：按旧行为传 off，由重试兜底
    return 'off' as GenerateOptions['reasoningEffort']
  }
}

/** 数据源预选：解析各层 patch → 探测各 MCP → 选最优搜索源。 */
async function detectSource(cache: SourceCache): Promise<McpSearchSource | undefined> {
  return preselectSearchSource({
    patchTexts: () => readPatchTexts(),
    probe: (url, headers) => probeMcpTools(mcpDeps(), url, headers),
    // 聚合 MCP（magpie）的搜索工具藏在 find_tools / call_tool 后面
    probeRouter: (url, headers) => probeRouterSearchSource(mcpDeps(), url, headers),
    cache,
  })
}

/**
 * Wire the pure pipeline to host services. `get` is the cordis `ctx.get`
 * resolver; services are resolved per request so plugin load order does not
 * matter. Missing services surface as typed errors, never a crash.
 *
 * 搜索端：数据源预选（MCP 直连 exa/通用搜索类 → ctx.web.search 兜底），
 * MCP 命中不再触发官方 web search（用户内网代理不支持 Anthropic Messages
 * API 搜索端点，返回 HTML 报错）。
 * 生成端模型：优先 DSH 默认模型（agent-default-model 服务），缺失回退官方
 * route。reasoningEffort 强制 off（per-request，不改全局）：热梗/状态语是
 * 「检索+格式化」任务，用户默认 max（thinking）实测把生成拖到数十秒；
 * off 只快不慢且质量足够。
 */
export function createGenerateRoutes(
  get: (name: string) => unknown,
  opts?: {
    searchSourceOverride?: McpSearchSource | null
    cacheOverride?: SourceCache
  },
): GenerateRoutes {
  const cache = opts?.cacheOverride ?? new SourceCache()
  return {
    generate: async (req): Promise<GenerateOutcome> => {
      const llm = get('llm') as LlmLike | undefined
      if (llm === undefined || typeof llm.stream !== 'function') {
        return { ok: false, error: serviceError('llm-unavailable', 'llm service unavailable') }
      }
      const defaultModel = (
        get('agentDefaultModel') as DefaultModelLike | undefined
      )?.currentSelection?.()
      const llmConfig = {
        provider: defaultModel?.provider ?? 'deepseek-official',
        model: defaultModel?.model ?? 'deepseek-v4-flash',
      }
      const reasoningEffort =
        defaultModel?.reasoningEffort !== undefined
          ? await pickReasoningEffort(llm, llmConfig.provider, llmConfig.model)
          : undefined

      // 方案 B：搜索按「MCP 直连 → ctx.web → 后台 agent 自己搜」候选链推进。
      // 单层失败不再让按钮直接报废，只有全部失败才把错误交给用户。
      const overridden = 'searchSourceOverride' in (opts ?? {})
      const source = overridden ? opts?.searchSourceOverride : await detectSource(cache)
      const query = queryForLocale(req.locale)

      const candidates: Array<{
        run: () => Promise<readonly { url: string; title?: string; snippet?: string }[]>
      }> = []
      if (source != null) {
        candidates.push({
          run: () => mcpSearch(mcpDeps(), source, query, { maxResults: SEARCH_MAX_RESULTS }),
        })
      }
      const web = get('web') as WebLike | undefined
      if (web !== undefined && typeof web.search === 'function') {
        candidates.push({
          run: async () => (await web.search({ query, maxResults: SEARCH_MAX_RESULTS })).sources,
        })
      }

      let sources: readonly { url: string; title?: string; snippet?: string }[] | undefined
      let firstError: GenerateError | undefined
      for (const candidate of candidates) {
        try {
          const found = await candidate.run()
          if (found.length > 0) {
            sources = found
            break
          }
          if (firstError === undefined) {
            firstError = serviceError('search-failed', 'no search results')
          }
        } catch (err) {
          if (firstError === undefined) {
            firstError = serviceError(
              'search-failed',
              err instanceof Error ? err.message : String(err),
            )
          }
        }
      }

      const complete = async (system: string, user: string): Promise<string> => {
        const run = async (effort: GenerateOptions['reasoningEffort'] | undefined) =>
          collectText(
            await llm.stream({
              ...llmConfig,
              ...(effort !== undefined ? { reasoningEffort: effort } : {}),
              system,
              messages: [
                createUserMessage({
                  content: [{ type: 'text', text: user }],
                  source: { kind: 'user' },
                }),
              ],
              maxTokens: 2000,
            }),
          )
        try {
          return await run(reasoningEffort)
        } catch (err) {
          // 能力查询缺失/落后于实际 adapter 时别让按钮整个失效：
          // 去掉 effort 再试一次（provider 用自身默认档）。
          if (reasoningEffort !== undefined && /UNSUPPORTED_REASONING_EFFORT/.test(String(err))) {
            return await run(undefined)
          }
          throw err
        }
      }

      if (sources !== undefined) {
        return completePhrases({ complete }, req, sources)
      }

      // 兜底：起一个后台 agent 会话，让它用当前环境真正可用的工具自己检索。
      const agents = get('agents') as AgentsLike | undefined
      if (agents !== undefined && typeof agents.create === 'function') {
        const agentOptions: Record<string, unknown> = {
          provider: llmConfig.provider,
          model: llmConfig.model,
          maxTokens: 2000,
          ...(reasoningEffort !== undefined ? { reasoningEffort } : {}),
        }
        return generateViaAgent(
          { run: (prompt) => runBackgroundAgent(agents, prompt, agentOptions) },
          req,
        )
      }
      if (firstError !== undefined) return { ok: false, error: firstError }
      return {
        ok: false,
        error: serviceError('web-unavailable', 'web search service unavailable'),
      }
    },
  }
}
