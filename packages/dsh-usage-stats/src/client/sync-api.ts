import type { PriceRow } from './card-model'

export interface SyncPriceSource {
  url: string
  title?: string
}

export interface SyncPriceResult {
  prices: PriceRow[]
  sources: SyncPriceSource[]
  /** true = 官方 web search 不可用，已降级子代理检索（结果仍有效）。 */
  syncFallback?: boolean
  /** 本次检索的模型清单；空或缺省 = 未指定（按主流组合检索）。 */
  requested?: string[]
  /** 清单里没检索到价格的模型（已跳过）；缺省 = host 未提供。 */
  skipped?: string[]
}

export type SyncPriceApiResult =
  { ok: true; value: SyncPriceResult } | { ok: false; error: { code: string; message: string } }

/** 错误码 → locale key（未知码回退 bad-request 文案键）。 */
export function syncErrorKey(code: string): string {
  const known = [
    'transport',
    'web-unavailable',
    'search-failed',
    'llm-unavailable',
    'generation-failed',
    'parse-failed',
    'bad-request',
    'internal',
  ]
  return known.includes(code) ? 'sync.error.' + code : 'sync.error.bad-request'
}

/**
 * Official-extension transport: POSTs to the host plugin's exact route
 * /usage-stats/sync-prices (dsh-host-webserver) — same-origin, no CORS.
 */
export function syncPricesApi(payload: { models?: string[] } = {}): Promise<SyncPriceApiResult> {
  return fetch('/usage-stats/sync-prices', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(payload),
  })
    .then(async (res): Promise<SyncPriceApiResult> => {
      if (!res.ok) {
        return {
          ok: false,
          error: {
            code: 'transport',
            message: 'transport failure for /usage-stats/sync-prices: HTTP ' + res.status,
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
          error: { code: 'transport', message: 'unexpected /usage-stats/sync-prices response' },
        }
      }
      const b = body as {
        ok: boolean
        value?: SyncPriceResult
        error?: { code?: string; message?: string }
      }
      if (b.ok) {
        if (
          b.value === undefined ||
          !Array.isArray(b.value.prices) ||
          !Array.isArray(b.value.sources)
        ) {
          return {
            ok: false,
            error: { code: 'transport', message: 'unexpected /usage-stats/sync-prices response' },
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
