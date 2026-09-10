import { createUserMessage, type GenerateOptions, type StreamChunk } from '@deepseek-ai/dsh-llm'
import { resolveDshHome } from '@deepseek-ai/dsh-home-paths'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import {
  mcpSearch,
  preselectSearchSource,
  probeMcpTools,
  SourceCache,
  type McpFetchDeps,
  type SearchSource as McpSearchSource,
} from '@gif156359098/dsh-search-lib'
import {
  SEARCH_MAX_RESULTS,
  syncPrices,
  type SyncPriceError,
  type SyncPriceErrorCode,
  type SyncPriceOutcome,
  type SyncPriceRoutes,
} from './sync-prices.js'

interface WebLike {
  search(req: {
    query: string
    maxResults?: number
  }): Promise<{ sources: readonly { url: string; title?: string; snippet?: string }[] }>
}

interface LlmLike {
  stream(options: GenerateOptions): AsyncIterable<StreamChunk>
}

/** DSH 默认模型选择（ctx.agentDefaultModel.currentSelection 的窄化面）。 */
interface DefaultModelLike {
  currentSelection(): { provider: string; model: string; reasoningEffort?: string }
}

/** Build a typed error for a missing host service. */
function serviceError(code: SyncPriceErrorCode, message: string): SyncPriceError {
  return { code, message }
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

/** 数据源预选：解析 $DSH_HOME/cordis.patch.yml → 探测各 MCP → 选最优搜索源。 */
async function detectSource(cache: SourceCache): Promise<McpSearchSource | undefined> {
  return preselectSearchSource({
    patchText: () => {
      try {
        return readFileSync(join(resolveDshHome(), 'cordis.patch.yml'), 'utf8')
      } catch {
        return null
      }
    },
    probe: (url, headers) => probeMcpTools(mcpDeps(), url, headers),
    cache,
  })
}

/**
 * Wire the pure pipeline to host services. `get` is the cordis `ctx.get`
 * resolver; services are resolved per request so plugin load order does not
 * matter. Missing services surface as typed errors, never a crash.
 *
 * `collectModels` supplies the "prefer these models" list for the AI search
 * (defaults to the DSH model library + the ledger's recorded models + the
 * configured price table models, see collect-models.ts); it is only queried
 * when the request doesn't name models.
 *
 * 数据源预选（点击时算法选择）：优先 MCP 直连（exa / 通用搜索类 MCP，
 * 见 search-algorithm）；未命中或探测失败 → 官方 ctx.web.search 兜底。
 * MCP 路径在结果上置 syncFallback 标记。 opts 供测试注入。
 */
export function createSyncPriceRoutes(
  get: (name: string) => unknown,
  collectModels?: () => Promise<string[]>,
  opts?: {
    /** 显式数据源覆盖；null = 确定不可用（走 web 兜底，跳过探测）；缺省 = 实时探测。 */
    searchSourceOverride?: McpSearchSource | null
    cacheOverride?: SourceCache
  },
): SyncPriceRoutes {
  const cache = opts?.cacheOverride ?? new SourceCache()
  return {
    syncPrices: async (req): Promise<SyncPriceOutcome> => {
      const llm = get('llm') as LlmLike | undefined
      if (llm === undefined || typeof llm.stream !== 'function') {
        return { ok: false, error: serviceError('llm-unavailable', 'llm service unavailable') }
      }
      let models: string[] = []
      if (req.models === undefined && collectModels !== undefined) {
        try {
          models = await collectModels()
        } catch {
          models = []
        }
      }

      // 预选数据源：测试注入（显式 null = 无探测）或实时探测；探测失败 → undefined（降级 ctx.web）
      const overridden = 'searchSourceOverride' in (opts ?? {})
      const source = overridden ? opts?.searchSourceOverride : await detectSource(cache)

      let search: (
        query: string,
      ) => Promise<{ sources: readonly { url: string; title?: string; snippet?: string }[] }>

      if (source != null) {
        search = async (query) => {
          const sources = await mcpSearch(
            mcpDeps(),
            { url: source.url, headers: source.headers, toolName: source.toolName },
            query,
          )
          return { sources }
        }
      } else {
        const web = get('web') as WebLike | undefined
        if (web === undefined || typeof web.search !== 'function') {
          return {
            ok: false,
            error: serviceError('web-unavailable', 'web search service unavailable'),
          }
        }
        search = async (query) => {
          const result = await web.search({ query, maxResults: SEARCH_MAX_RESULTS })
          return { sources: result.sources }
        }
      }

      // 生成端模型：优先 DSH 配置的默认模型（agent-default-model 服务），
      // 缺失时回退官方默认 route。reasoningEffort 一律强制 off（per-request，
      // 只影响本次调用不改全局）：价格表是「结构化提取+格式化」任务，深度
      // 思考（用户默认 max）实测把生成拖到 ~68s，off 只快不慢且质量足够。
      // 若用户模型不支持 off（第三方），adapter 会拒绝该档位——此时缺省
      // 不带 effort（用模型默认），由上层错误信息提示。
      const defaultModel = (
        get('agentDefaultModel') as DefaultModelLike | undefined
      )?.currentSelection?.()
      const llmConfig = {
        provider: defaultModel?.provider ?? 'deepseek-official',
        model: defaultModel?.model ?? 'deepseek-v4-flash',
        ...(defaultModel?.reasoningEffort !== undefined
          ? { reasoningEffort: 'off' as GenerateOptions['reasoningEffort'] }
          : {}),
      }
      const outcome = await syncPrices(
        {
          search,
          complete: async (system, user) =>
            collectText(
              await llm.stream({
                ...llmConfig,
                system,
                messages: [
                  createUserMessage({
                    content: [{ type: 'text', text: user }],
                    source: { kind: 'user' },
                  }),
                ],
                maxTokens: 8000,
              }),
            ),
        },
        { models },
      )
      if (outcome.ok && source != null) {
        return {
          ok: true,
          value: { ...outcome.value, syncFallback: true },
        }
      }
      return outcome
    },
  }
}

/**
 * 收集 LLM 流文本（memsearch 同款）：text-delta 拼接；终止 finish 的
 * error/aborted 视为失败并抛错（否则错误流会静默产出空文本，
 * 被上层误报为 "empty model output"）。
 */
export async function collectText(stream: AsyncIterable<StreamChunk>): Promise<string> {
  let text = ''
  for await (const chunk of stream) {
    if (chunk.type === 'text-delta') text += chunk.text
    if (chunk.type === 'finish') {
      const reason = chunk.reason as {
        kind?: string
        failure?: { message?: string; code?: string }
      }
      if (reason?.kind === 'error' || reason?.kind === 'aborted') {
        throw new Error(
          (reason.failure?.message ?? 'dsh model stream ' + reason?.kind) +
            (reason.failure?.code ? ' [' + reason.failure.code + ']' : ''),
        )
      }
    }
  }
  return text
}
