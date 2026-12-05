export type GenerateLocale = 'zh' | 'en'

export interface GenerateSource {
  url: string
  title?: string
}

export interface GenerateResult {
  phrases: string[]
  sources: GenerateSource[]
}

/** 旧宿主可能返回占位域名；只把可打开的网页 URL 交给预览。 */
function pageSources(value: unknown): GenerateSource[] {
  if (!Array.isArray(value)) return []
  const pages = new Map<string, GenerateSource>()
  for (const source of value) {
    if (typeof source?.url !== 'string') continue
    try {
      const url = new URL(source.url)
      if (
        !['http:', 'https:'].includes(url.protocol) ||
        url.username ||
        url.password ||
        url.hostname.replace(/\.$/, '') === 'mcp-search.local'
      )
        continue
      const title = typeof source.title === 'string' ? source.title.trim() : ''
      if (!pages.has(url.href)) pages.set(url.href, { url: url.href, ...(title && { title }) })
    } catch {
      // 无 URL 的素材不能作为来源链接。
    }
  }
  return [...pages.values()]
}

export type GenerateApiResult =
  { ok: true; value: GenerateResult } | { ok: false; error: { code: string; message: string } }

/** Official-extension transport: POSTs to the host plugin's exact route
 * /turn-status/generate (dsh-host-webserver) — same-origin, no CORS, no
 * credentials in the browser. Narrow { ok, value | error } envelope. */
export function generatePhrasesApi(payload: {
  locale: GenerateLocale
  count?: number
  mode?: 'deep'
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
        return {
          ok: true,
          value: { phrases: b.value.phrases, sources: pageSources(b.value.sources) },
        }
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
