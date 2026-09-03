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
  collectText,
  generatePhrases,
  SEARCH_MAX_RESULTS,
  type GenerateError,
  type GenerateErrorCode,
  type GenerateOutcome,
  type GenerateRoutes,
} from './generate.js'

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
function serviceError(code: GenerateErrorCode, message: string): GenerateError {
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
        ...(defaultModel?.reasoningEffort !== undefined
          ? { reasoningEffort: 'off' as GenerateOptions['reasoningEffort'] }
          : {}),
      }

      // 预选搜索源：测试注入（显式 null = 无探测）或实时探测；失败 → ctx.web 兜底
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

      const outcome = await generatePhrases(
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
                maxTokens: 2000,
              }),
            ),
        },
        req,
      )
      return outcome
    },
  }
}
