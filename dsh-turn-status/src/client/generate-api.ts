export type GenerateLocale = 'zh' | 'en'

export interface GenerateSource {
  url: string
  title?: string
}

export interface GenerateResult {
  phrases: string[]
  sources: GenerateSource[]
}

export type GenerateApiResult =
  { ok: true; value: GenerateResult } | { ok: false; error: { code: string; message: string } }

/** Official-extension transport: POSTs to the host plugin's exact route
 * /turn-status/generate (dsh-host-webserver) — same-origin, no CORS, no
 * credentials in the browser. Narrow { ok, value | error } envelope. */
export function generatePhrasesApi(payload: {
  locale: GenerateLocale
  count?: number
}): Promise<GenerateApiResult> {
  return fetch('/turn-status/generate', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(payload),
  })
    .then(async (res): Promise<GenerateApiResult> => {
      if (!res.ok) {
        return {
          ok: false,
          error: {
            code: 'transport',
            message: 'transport failure for /turn-status/generate: HTTP ' + res.status,
          },
        }
      }
      const body: unknown = await res.json().catch(() => undefined)
      if (
        typeof body !== 'object' ||
        body === null ||
        typeof (body as { ok?: unknown }).ok !== 'boolean'
      ) {
        return {
          ok: false,
          error: { code: 'transport', message: 'unexpected /turn-status/generate response' },
        }
      }
      const b = body as {
        ok: boolean
        value?: GenerateResult
        error?: { code?: string; message?: string }
      }
      if (b.ok) {
        if (b.value === undefined || !Array.isArray(b.value.phrases)) {
          return {
            ok: false,
            error: { code: 'transport', message: 'unexpected /turn-status/generate response' },
          }
        }
        return { ok: true, value: b.value }
      }
      return {
        ok: false,
        error: { code: b.error?.code ?? 'unknown', message: b.error?.message ?? 'unknown error' },
      }
    })
    .catch((err) => ({
      ok: false,
      error: { code: 'transport', message: err instanceof Error ? err.message : String(err) },
    }))
}
