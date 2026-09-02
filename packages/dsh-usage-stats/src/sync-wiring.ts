import { createUserMessage, type GenerateOptions, type StreamChunk } from '@deepseek-ai/dsh-llm'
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

/** Build a typed error for a missing host service. */
function serviceError(code: SyncPriceErrorCode, message: string): SyncPriceError {
  return { code, message }
}

/**
 * Wire the pure pipeline to host services. `get` is the cordis `ctx.get`
 * resolver; services are resolved per request so plugin load order does not
 * matter. Missing services surface as typed errors, never a crash.
 *
 * `collectModels` supplies the "prefer these models" list for the AI search
 * (defaults to the ledger's recorded models + the configured price table
 * models); it is only queried when the request doesn't name models.
 */
export function createSyncPriceRoutes(
  get: (name: string) => unknown,
  collectModels?: () => Promise<string[]>,
): SyncPriceRoutes {
  return {
    syncPrices: async (req): Promise<SyncPriceOutcome> => {
      const web = get('web') as WebLike | undefined
      if (web === undefined || typeof web.search !== 'function') {
        return {
          ok: false,
          error: serviceError('web-unavailable', 'web search service unavailable'),
        }
      }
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
      return syncPrices(
        {
          search: async (query) => {
            const result = await web.search({ query, maxResults: SEARCH_MAX_RESULTS })
            return { sources: result.sources }
          },
          complete: async (system, user) =>
            collectText(
              await llm.stream({
                provider: 'deepseek-official',
                model: 'deepseek-v4-flash',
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
        { models },
      )
    },
  }
}

/** Collect text-delta chunks from an llm stream into one string. */
export async function collectText(stream: AsyncIterable<StreamChunk>): Promise<string> {
  let text = ''
  for await (const chunk of stream) {
    if (chunk.type === 'text-delta') text += chunk.text
  }
  return text
}
