import { createUserMessage, type GenerateOptions, type StreamChunk } from '@deepseek-ai/dsh-llm'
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

/** Build a typed error for a missing host service. */
function serviceError(code: GenerateErrorCode, message: string): GenerateError {
  return { code, message }
}

/**
 * Wire the pure pipeline to host services. `get` is the cordis `ctx.get`
 * resolver; services are resolved per request so plugin load order does not
 * matter. Missing services surface as typed errors, never a crash.
 */
export function createGenerateRoutes(get: (name: string) => unknown): GenerateRoutes {
  return {
    generate: async (req): Promise<GenerateOutcome> => {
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
      return generatePhrases(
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
                maxTokens: 800,
              }),
            ),
        },
        req,
      )
    },
  }
}
