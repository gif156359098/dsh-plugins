export type Range = 'today' | '7d' | '30d' | 'all'

export interface UsageTotals {
  requests: number
  inputHit: number
  inputMiss: number
  output: number
  tokens: number
  costPeak: number
  costOff: number
  cost: number
  models: number
  /** 不同供应商数。 */
  providers: number
}

export interface UsageModelRow {
  provider: string
  model: string
  requests: number
  inputHit: number
  inputMiss: number
  output: number
  tokens: number
  costPeak: number
  costOff: number
  cost: number
  /** 用 2/3/4 级兜底规则计费时命中的规则键（去重、按首次命中顺序）。 */
  fallback?: string[]
}

export interface UsageDayRow {
  day: string
  requests: number
  tokens: number
  tokenPeak: number
  tokenOff: number
  costPeak: number
  costOff: number
}

export interface UsageHourRow {
  hour: number
  tokens: number
  tokenPeak: number
  tokenOff: number
  costPeak: number
  costOff: number
}

export interface UsageSummary {
  totals: UsageTotals
  byModel: UsageModelRow[]
  daily: UsageDayRow[]
  hourly: UsageHourRow[]
  meta: {
    enabled: boolean
    unPricedModels: string[]
    corruptedCount: number
    since: number | null
    /** Ledger append failures since startup; absent on older hosts -> 0. */
    writeFailures?: number
  }
}

export type UsageApiResult =
  { ok: true; value: UsageSummary } | { ok: false; error: { code: string; message: string } }

export interface UsageApi {
  summary(payload: { range: Range }): Promise<UsageApiResult>
}

/**
 * Official-extension transport: the host plugin registers the exact route
 * /usage-stats/summary on the webServer service (dsh-host-webserver), so the
 * browser half talks to the plugin directly — no CLI patch involved. The wire
 * contract is the narrow { ok, value | error } envelope.
 */
export function usageApi(): UsageApi {
  return {
    summary: async (payload) => {
      try {
        const res = await fetch('/usage-stats/summary', {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify(payload),
        })
        if (!res.ok) {
          return {
            ok: false,
            error: {
              code: 'transport',
              message: 'transport failure for /usage-stats/summary: HTTP ' + res.status,
            },
          }
        }
        const body: unknown = await res.json()
        if (
          typeof body !== 'object' ||
          body === null ||
          typeof (body as { ok?: unknown }).ok !== 'boolean'
        ) {
          return {
            ok: false,
            error: { code: 'transport', message: 'unexpected /usage-stats/summary response' },
          }
        }
        const b = body as {
          ok: boolean
          value?: UsageSummary
          error?: { code?: string; message?: string }
        }
        if (b.ok) {
          if (b.value === undefined) {
            return {
              ok: false,
              error: { code: 'transport', message: 'unexpected /usage-stats/summary response' },
            }
          }
          return { ok: true, value: b.value }
        }
        return {
          ok: false,
          error: { code: b.error?.code ?? 'unknown', message: b.error?.message ?? 'unknown error' },
        }
      } catch (err) {
        return {
          ok: false,
          error: { code: 'transport', message: err instanceof Error ? err.message : String(err) },
        }
      }
    },
  }
}
