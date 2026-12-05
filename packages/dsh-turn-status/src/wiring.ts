import { createUserMessage, type GenerateOptions, type StreamChunk } from '@deepseek-ai/dsh-llm'
import { resolveDshHome } from '@deepseek-ai/dsh-home-paths'
import { createHash, randomUUID } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import {
  mcpSearch,
  preselectSearchSources,
  probeMcpTools,
  probeRouterSearchSources,
  SourceCache,
  type McpFetchDeps,
  type SearchSource as McpSearchSource,
} from './search/index.js'
import {
  collectText,
  completePhrases,
  queryForLocale,
  usableMaterials,
  validateRequest,
  type SearchMaterial,
  SEARCH_MAX_RESULTS,
  type GenerateError,
  type GenerateErrorCode,
  type GenerateOutcome,
  type GenerateRoutes,
} from './generate.js'
import { AGENT_FALLBACK_TIMEOUT_MS, generateViaAgent, lastAssistantText } from './agent-fallback.js'

interface WebLike {
  search(
    req: {
      query: string
      maxResults?: number
      llmProvider?: string
    },
    signal?: AbortSignal,
  ): Promise<{ sources: readonly SearchMaterial[] }>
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
      reject(new Error('operation timed out after ' + ms + 'ms'))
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
  let handle: AgentHandleLike | undefined
  let timedOut = false
  const session = async () => {
    handle = await agents.create({
      sessionId: randomUUID(),
      meta: { cwd: process.cwd() },
      agentOptions,
    })
    try {
      if (timedOut) return ''
      handle.agent.followup(
        createUserMessage({ content: [{ type: 'text', text: prompt }], source: { kind: 'user' } }),
      )
      await handle.agent.whenIdle()
      return lastAssistantText(handle.agent.session.snapshotEvents())
    } finally {
      await dispose()
    }
  }
  // create 或 dispose 本身也可能挂起。迟到的 handle 只释放，不发起轮次。
  const dispose = () => {
    const owned = handle
    handle = undefined
    return owned?.dispose().catch(() => {})
  }
  return withTimeout(session(), AGENT_FALLBACK_TIMEOUT_MS, () => {
    timedOut = true
    try {
      handle?.agent.cancel?.()
    } finally {
      void dispose()
    }
  })
}

/** MCP fetch 依赖（全局 fetch；超时/上限默认，测试可注入）。 */
function mcpDeps(timeoutMs: number): McpFetchDeps {
  return {
    fetch: async (url, init) => {
      const response = await fetch(url, init)
      return {
        status: response.status,
        headers: response.headers,
        body: response.body as AsyncIterable<Uint8Array> | null,
      }
    },
    timeoutMs,
    maxBytes: 2 * 1024 * 1024,
  }
}

interface ProfilePaths {
  home?: string
  patchPath: string
  overlayPaths?: readonly string[]
}

/** 按 app-boot 的优先级读取当前启动上下文，不猜测其他 profile。 */
export function readPatchTexts(
  home: string = resolveDshHome(),
  profile?: ProfilePaths,
): Array<string | null> {
  const paths = [
    ...(profile?.patchPath ? [profile.patchPath] : []),
    join(home, 'cordis.patch.yml'),
    ...(profile?.overlayPaths ?? []),
  ]
  return paths.map((path) => {
    try {
      return readFileSync(path, 'utf8')
    } catch (err) {
      if (
        (err as NodeJS.ErrnoException).code === 'ENOENT' &&
        !profile?.overlayPaths?.includes(path)
      )
        return null
      throw err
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
    const controller = new AbortController()
    const info = await withTimeout(
      llm.resolveModelInfo(provider, model, controller.signal),
      2000,
      () => controller.abort(),
    )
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

/** 探测超时和候选调用共享预算，给宿主 web 留独立的回退机会。 */
const DISCOVERY_RPC_MS = 2500
const MCP_SEARCH_BUDGET_MS = 8500
const WEB_SEARCH_MS = 6000
const MATERIAL_TTL_MS = 5 * 60_000

function materialKey(profile: ProfilePaths | undefined, source: McpSearchSource, query: string) {
  return createHash('sha256')
    .update(JSON.stringify([profile?.patchPath, profile?.home, query, source]))
    .digest('hex')
}

async function detectSources(
  cache: SourceCache,
  profile?: ProfilePaths,
): Promise<McpSearchSource[]> {
  const fetchDeps = mcpDeps(DISCOVERY_RPC_MS)
  return preselectSearchSources({
    patchTexts: () => readPatchTexts(profile?.home, profile),
    probe: (url, headers) => probeMcpTools(fetchDeps, url, headers),
    probeRouter: (url, headers, finder) =>
      probeRouterSearchSources(fetchDeps, url, headers, finder),
    cache,
  })
}
export function createGenerateRoutes(
  resolveService: (name: string) => unknown,
  opts?: {
    searchSourceOverride?: McpSearchSource | McpSearchSource[] | null
    cacheOverride?: SourceCache
  },
): GenerateRoutes {
  const get = (name: string): unknown => {
    try {
      return resolveService(name)
    } catch {
      return undefined
    }
  }
  const cache = opts?.cacheOverride ?? new SourceCache()
  const materials = new Map<string, { expires: number; sources: SearchMaterial[] }>()
  return {
    generate: async (req): Promise<GenerateOutcome> => {
      const invalid = validateRequest(req)
      if (invalid) return { ok: false, error: invalid }
      const agents = get('agents') as AgentsLike | undefined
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

      if (req.mode === 'deep') {
        if (!agents?.create)
          return { ok: false, error: serviceError('agent-failed', 'agent service unavailable') }
        const agentOptions = {
          ...llmConfig,
          maxTokens: 2000,
          ...(reasoningEffort === undefined ? {} : { reasoningEffort }),
        }
        return generateViaAgent(
          { run: (prompt) => runBackgroundAgent(agents, prompt, agentOptions) },
          req,
        )
      }

      const profile = get('profileContext') as ProfilePaths | undefined
      const query = queryForLocale(req.locale)
      const deadline = Date.now() + MCP_SEARCH_BUDGET_MS
      const configured = opts?.searchSourceOverride
      const candidates =
        configured === undefined
          ? await detectSources(cache, profile).catch(() => [])
          : Array.isArray(configured)
            ? configured
            : configured === null
              ? []
              : [configured]
      let sources: SearchMaterial[] = []
      // 在本次仍启用的候选中找缓存，避免每次生成都先等同一个失效端点。
      for (const source of candidates) {
        const hit = materials.get(materialKey(profile, source, query))
        if (hit && hit.expires > Date.now()) {
          sources = hit.sources
          break
        }
      }
      for (const source of candidates) {
        if (sources.length) break
        const remaining = deadline - Date.now()
        if (remaining <= 0) break
        const key = materialKey(profile, source, query)
        try {
          const found = await mcpSearch(mcpDeps(Math.min(3500, remaining)), source, query, {
            maxResults: SEARCH_MAX_RESULTS,
          })
          sources = usableMaterials(found)
          if (!sources.length) continue
          if (materials.size >= 32) materials.delete(materials.keys().next().value!)
          materials.set(key, { expires: Date.now() + MATERIAL_TTL_MS, sources })
          break
        } catch {
          /* 继续下一个候选；错误文本可能含有认证信息。 */
        }
      }
      const web = get('web') as WebLike | undefined
      if (!sources.length && web?.search) {
        const controller = new AbortController()
        try {
          const result = await withTimeout(
            web.search(
              { query, maxResults: SEARCH_MAX_RESULTS, llmProvider: llmConfig.provider },
              controller.signal,
            ),
            WEB_SEARCH_MS,
            () => controller.abort(),
          )
          sources = usableMaterials(result.sources)
        } catch {
          /* 返回稳定错误码，不把供应商诊断下发浏览器。 */
        }
      }
      if (!sources.length) {
        if (agents?.create)
          return {
            ok: false,
            error: serviceError(
              'deep-search-available',
              'no usable fast search results; deep search available',
            ),
          }
        return {
          ok: false,
          error:
            candidates.length || web?.search
              ? serviceError('search-failed', 'no usable search results')
              : serviceError('web-unavailable', 'web search service unavailable'),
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

      return completePhrases({ complete }, req, sources)
    },
  }
}
