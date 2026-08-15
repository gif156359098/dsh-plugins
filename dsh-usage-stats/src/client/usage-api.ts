export type Range = "today" | "7d" | "30d" | "all"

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
}

export interface UsageModelRow {
  model: string
  requests: number
  inputHit: number
  inputMiss: number
  output: number
  tokens: number
  costPeak: number
  costOff: number
  cost: number
}

export interface UsageDayRow {
  day: string
  requests: number
  tokens: number
  costPeak: number
  costOff: number
}

export interface UsageHourRow {
  hour: number
  tokens: number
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
  | { ok: true; value: UsageSummary }
  | { ok: false; error: { code: string; message: string } }

export interface UsageApi {
  summary(payload: { range: Range }): Promise<UsageApiResult>
}

/**
 * The real WebApiClient.callUnary resolves the FULL transport envelope
 * { rpcId, result: { ok, value | error } } (verified in dsh-client-connection
 * lib/client.js). The narrow { ok, value | error } shape (fixtures/tests) is
 * tolerated too. Anything else degrades to a transport error instead of
 * crashing consumers with "Cannot read properties of undefined".
 */
function normalizeUnaryResult(raw: unknown): UsageApiResult {
  const candidate =
    (raw as { result?: { ok?: boolean; value?: UsageSummary; error?: { code?: string; message?: string } } } | null | undefined)
      ?.result ?? raw
  if (candidate === null || typeof candidate !== "object" || typeof (candidate as { ok?: unknown }).ok !== "boolean") {
    return { ok: false, error: { code: "transport", message: "unexpected usage.summary response" } }
  }
  if ((candidate as { ok: boolean }).ok) {
    const value = (candidate as { value?: UsageSummary }).value
    if (value === undefined) {
      return { ok: false, error: { code: "transport", message: "unexpected usage.summary response" } }
    }
    return { ok: true, value }
  }
  const err = (candidate as { error?: { code?: string; message?: string } }).error
  return { ok: false, error: { code: err?.code ?? "unknown", message: err?.message ?? "unknown RPC error" } }
}

export function usageApi(api: unknown): UsageApi {
  const usage = (api as { usage?: UsageApi } | undefined)?.usage
  return {
    summary: async (payload) => {
      if (usage === undefined || typeof usage.summary !== "function") {
        return { ok: false, error: { code: "usage-stats-unavailable", message: "usage RPC missing (patch not applied)" } }
      }
      try {
        return normalizeUnaryResult(await usage.summary(payload))
      } catch (err) {
        return { ok: false, error: { code: "transport", message: err instanceof Error ? err.message : String(err) } }
      }
    },
  }
}
