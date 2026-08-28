import { costOf, isPeakTime, type HourWindow, type PriceRow, type UsageRecord } from './pricing'

export type Range = 'today' | '7d' | '30d' | 'all'

export interface Totals {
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

export interface ModelAgg {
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

export interface DayAgg {
  day: string
  requests: number
  tokens: number
  tokenPeak: number
  tokenOff: number
  costPeak: number
  costOff: number
}

export interface HourAgg {
  hour: number
  tokens: number
  tokenPeak: number
  tokenOff: number
  costPeak: number
  costOff: number
}

export interface SummaryMeta {
  enabled: boolean
  unPricedModels: string[]
  corruptedCount: number
  since: number | null
  writeFailures: number
}

export interface Summary {
  totals: Totals
  byModel: ModelAgg[]
  daily: DayAgg[]
  hourly: HourAgg[]
  meta: SummaryMeta
}

export function localDayKey(time: number): string {
  const d = new Date(time)
  const mm = String(d.getMonth() + 1).padStart(2, '0')
  const dd = String(d.getDate()).padStart(2, '0')
  return d.getFullYear() + '-' + mm + '-' + dd
}

function startOfDay(time: number): number {
  const d = new Date(time)
  return new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime()
}

function dayKeyAt(time: number, daysBack: number): string {
  const d = new Date(startOfDay(time) - daysBack * 86_400_000)
  const mm = String(d.getMonth() + 1).padStart(2, '0')
  const dd = String(d.getDate()).padStart(2, '0')
  return d.getFullYear() + '-' + mm + '-' + dd
}

function priceFor(model: string, prices: PriceRow[]) {
  return prices.find((p) => p.model === model)
}

export function summarize(
  records: UsageRecord[],
  opts: {
    range: Range
    now: number
    prices: PriceRow[]
    windows: HourWindow[]
    enabled: boolean
    corruptedCount: number
    writeFailures?: number
  },
): Summary {
  // meta.since is ledger-wide (the earliest recorded row), computed BEFORE
  // range filtering so the 记录自 label stays correct for every range.
  let since: number | null = null
  for (const r of records) {
    if (since === null || r.time < since) since = r.time
  }
  const start =
    opts.range === 'all'
      ? 0
      : startOfDay(opts.now) -
        (opts.range === 'today' ? 0 : opts.range === '7d' ? 6 : 29) * 86_400_000
  const filtered = records.filter((r) => r.time >= start)
  const unPriced = new Set<string>()

  const totals: Totals = {
    requests: 0,
    inputHit: 0,
    inputMiss: 0,
    output: 0,
    tokens: 0,
    costPeak: 0,
    costOff: 0,
    cost: 0,
    models: 0,
  }
  const byModel = new Map<string, ModelAgg>()
  const byDay = new Map<string, DayAgg>()
  const byHour = new Map<number, HourAgg>()
  for (let h = 0; h < 24; h++)
    byHour.set(h, { hour: h, tokens: 0, tokenPeak: 0, tokenOff: 0, costPeak: 0, costOff: 0 })

  const dayCount =
    opts.range === 'today' ? 1 : opts.range === '7d' ? 7 : opts.range === '30d' ? 30 : 0
  for (let i = dayCount - 1; i >= 0; i--) {
    const key = dayKeyAt(opts.now, i)
    byDay.set(key, {
      day: key,
      requests: 0,
      tokens: 0,
      tokenPeak: 0,
      tokenOff: 0,
      costPeak: 0,
      costOff: 0,
    })
  }

  for (const r of filtered) {
    const price = priceFor(r.model, opts.prices)
    if (price === undefined) unPriced.add(r.model)
    const hour = new Date(r.time).getHours()
    // 官方规则：工作日高峰窗口内为高峰，周六/周日全天闲时（isPeakTime）
    const peak = isPeakTime(r.time, opts.windows)
    const p =
      price === undefined
        ? { hit: 0, miss: 0, out: 0 }
        : peak
          ? { hit: price.peakHit, miss: price.peakMiss, out: price.peakOut }
          : { hit: price.offHit, miss: price.offMiss, out: price.offOut }
    const cost = costOf(r, p)
    // dsh-llm TokenUsage：inputTokens 为纯未命中，命中在 cacheReadTokens
    const missInput = r.input

    totals.requests += 1
    totals.inputHit += r.cacheRead
    totals.inputMiss += missInput
    totals.output += r.output
    totals.tokens += r.input + r.cacheRead + r.cacheWrite + r.output
    if (peak) totals.costPeak += cost
    else totals.costOff += cost

    let m = byModel.get(r.model)
    if (m === undefined) {
      m = {
        model: r.model,
        requests: 0,
        inputHit: 0,
        inputMiss: 0,
        output: 0,
        tokens: 0,
        costPeak: 0,
        costOff: 0,
        cost: 0,
      }
      byModel.set(r.model, m)
    }
    m.requests += 1
    m.inputHit += r.cacheRead
    m.inputMiss += missInput
    m.output += r.output
    m.tokens += r.input + r.cacheRead + r.cacheWrite + r.output
    if (peak) m.costPeak += cost
    else m.costOff += cost
    m.cost += cost

    const dk = localDayKey(r.time)
    let d = byDay.get(dk)
    if (d === undefined) {
      d = { day: dk, requests: 0, tokens: 0, tokenPeak: 0, tokenOff: 0, costPeak: 0, costOff: 0 }
      byDay.set(dk, d)
    }
    d.requests += 1
    d.tokens += r.input + r.cacheRead + r.cacheWrite + r.output
    if (peak) {
      d.tokenPeak += r.input + r.cacheRead + r.cacheWrite + r.output
      d.costPeak += cost
    } else {
      d.tokenOff += r.input + r.cacheRead + r.cacheWrite + r.output
      d.costOff += cost
    }

    const h = byHour.get(hour)!
    h.tokens += r.input + r.cacheRead + r.cacheWrite + r.output
    if (peak) {
      h.tokenPeak += r.input + r.cacheRead + r.cacheWrite + r.output
      h.costPeak += cost
    } else {
      h.tokenOff += r.input + r.cacheRead + r.cacheWrite + r.output
      h.costOff += cost
    }
  }

  totals.cost = totals.costPeak + totals.costOff
  totals.models = byModel.size
  const byModelList = [...byModel.values()].sort((a, b) => b.cost - a.cost)
  const daily = [...byDay.values()].sort((a, b) => (a.day < b.day ? -1 : 1))
  const hourly = [...byHour.values()].sort((a, b) => a.hour - b.hour)

  return {
    totals,
    byModel: byModelList,
    daily,
    hourly,
    meta: {
      enabled: opts.enabled,
      unPricedModels: [...unPriced].sort(),
      corruptedCount: opts.corruptedCount,
      since,
      writeFailures: opts.writeFailures ?? 0,
    },
  }
}
