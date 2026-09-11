import { costOf, formatKey, matchPriceAt, type PriceRule, type UsageRecord } from './pricing'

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
  /** provider/model 组合数。 */
  models: number
  /** 不同供应商数。 */
  providers: number
}

export interface ModelAgg {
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

/**
 * v2：单价由「规则匹配」（matchPriceAt：星期 × 时段最具体命中）决定，
 * 不再依赖每条记录的 peak/off 双档与全局窗口；「高峰/闲时」分类与单价
 * 同源——命中带时段（hours 非空）的规则 → 高峰，命中全天兜底规则（或
 * 未配置价格）→ 闲时，第三方全天同价模型因此天然归入闲时（无虚假高峰）。
 *
 * 聚合键为 (provider, model)：同名模型跨供应商分成两行；未定价记录按 0 计费
 * 并计入 meta.unPricedModels（复合标识 provider/model）。
 */
export function summarize(
  records: UsageRecord[],
  opts: {
    range: Range
    now: number
    prices: PriceRule[]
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
  const fallbackByKey = new Map<string, Set<string>>()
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
    providers: 0,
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
    const key = r.provider + '\u0000' + r.model
    const match = matchPriceAt(r.provider, r.model, r.time, opts.prices)
    const price = match?.rule
    if (price === undefined) {
      unPriced.add(formatKey(r))
    } else if (match !== undefined && match.tier > 1) {
      const set = fallbackByKey.get(key) ?? new Set<string>()
      set.add(formatKey(price))
      fallbackByKey.set(key, set)
    }
    const hour = new Date(r.time).getHours()
    // 分类与单价同源：命中带时段的规则 → 高峰；全天兜底/未配置 → 闲时
    const peak = price !== undefined && price.hours !== ''
    const p =
      price === undefined
        ? { hit: 0, miss: 0, out: 0 }
        : { hit: price.hit, miss: price.miss, out: price.out }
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

    let m = byModel.get(key)
    if (m === undefined) {
      m = {
        provider: r.provider,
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
      byModel.set(key, m)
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

  for (const [key, set] of fallbackByKey) {
    const m = byModel.get(key)
    // Set 天然保留插入顺序 = 首次命中顺序（spec §2.4），不做字典序排序
    if (m !== undefined && set.size > 0) m.fallback = [...set]
  }

  totals.cost = totals.costPeak + totals.costOff
  totals.models = byModel.size
  totals.providers = new Set([...byModel.values()].map((m) => m.provider)).size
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
