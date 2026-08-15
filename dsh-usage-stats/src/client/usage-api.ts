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

export function usageApi(api: unknown): UsageApi {
  const usage = (api as { usage?: UsageApi } | undefined)?.usage
  return {
    summary: async (payload) => {
      if (usage === undefined || typeof usage.summary !== "function") {
        return { ok: false, error: { code: "usage-stats-unavailable", message: "usage RPC missing (patch not applied)" } }
      }
      try {
        return await usage.summary(payload)
      } catch (err) {
        return { ok: false, error: { code: "transport", message: err instanceof Error ? err.message : String(err) } }
      }
    },
  }
}
