// 从内存索引聚合出各维度结果。纯函数。成本按读取时的价格表计算（spec §9）：
// 改价格表立刻重算全史，不需要重扫会话。
import { rowTokens, type AggBucket, type SessionEntry, type SessionMeta } from './model'
import { costOf, formatKey, matchPriceAt, type PriceRule, type UsageRecord } from './pricing'

export type Range = 'today' | '7d' | '30d' | 'all' | 'custom'

/** 聚合键分隔符（与 extract.ts 同款：NUL 不会出现在 provider/model 里）。 */
const SEP_MODEL = '\u0000'

export interface Bucket {
  requests: number
  input: number
  cacheRead: number
  cacheWrite: number
  output: number
  reasoning: number
  tokens: number
  cost: number
  /** 高峰（命中带 hours 的规则）费用与 token */
  costPeak: number
  tokenPeak: number
  /** 闲时（全天兜底规则 / 未定价）费用与 token */
  costOff: number
  tokenOff: number
}

export interface QueryResult {
  totals: Bucket & { sessions: number }
  byProject: Array<{ cwd: string } & Bucket>
  byDepth: { main: Bucket; subagent: Bucket }
  byModel: Array<{ provider: string; model: string; fallback?: string[] } & Bucket>
  daily: Array<{ day: string } & Bucket>
  hourly: Array<
    {
      hour: number
      tokens: number
      cost: number
      tokenPeak: number
      tokenOff: number
      costPeak: number
      costOff: number
    } & Pick<Bucket, 'input' | 'cacheRead' | 'output' | 'reasoning'>
  >
  sessions: Array<{ id: string; meta: SessionMeta } & Bucket>
  meta: {
    unPricedModels: string[]
    failedSessions: number
    /** 索引未落盘（写失败）——降级必须可见（spec §11）。 */
    degraded: boolean
    /** 配置开关快照（客户端靠它决定是否隐藏用量 UI）。 */
    enabled: boolean
    /** 有数据的最早一天（本地日键起点），无数据为 null。 */
    since: number | null
  }
}

export interface QueryOptions {
  range: Range
  now: number
  prices: PriceRule[]
  from?: number
  to?: number
  /** 只过滤显示，绝不删除任何源数据（spec §14）。0 = 全部。 */
  retentionDays?: number
  /** 索引写入是否降级（由调用方从 IndexStore 传入）。 */
  degraded?: boolean
  /** 配置开关快照（默认 true）。 */
  enabled?: boolean
}

function emptyBucket(): Bucket {
  return {
    requests: 0,
    input: 0,
    cacheRead: 0,
    cacheWrite: 0,
    output: 0,
    reasoning: 0,
    tokens: 0,
    cost: 0,
    costPeak: 0,
    tokenPeak: 0,
    costOff: 0,
    tokenOff: 0,
  }
}

function startOfDay(time: number): number {
  const d = new Date(time)
  return new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime()
}

/** 把 (本地日键, 本地小时) 还原成时间戳，供价格规则匹配（峰谷规则按小时判定）。 */
export function bucketTime(day: string, hour: number): number {
  const [y, m, d] = day.split('-').map(Number)
  return new Date(y ?? 1970, (m ?? 1) - 1, d ?? 1, hour).getTime()
}

function rangeBounds(opts: QueryOptions): { lo: number; hi: number } {
  if (opts.range === 'custom') {
    const lo = opts.from ?? 0
    const hi = opts.to ?? 0
    // from > to 视为空区间，绝不退化成全量
    return hi <= lo ? { lo: 0, hi: 0 } : { lo, hi }
  }
  if (opts.range === 'all') {
    const retention =
      typeof opts.retentionDays === 'number' && opts.retentionDays > 0
        ? startOfDay(opts.now) - opts.retentionDays * 86_400_000
        : 0
    return { lo: retention, hi: Number.POSITIVE_INFINITY }
  }
  const days = opts.range === 'today' ? 0 : opts.range === '7d' ? 6 : 29
  return { lo: startOfDay(opts.now) - days * 86_400_000, hi: Number.POSITIVE_INFINITY }
}

/** 峰谷与定价同源：命中带时段（hours 非空）的规则 = 高峰；全天兜底/未定价 = 闲时。 */
function addBucket(target: Bucket, b: AggBucket, cost: number, peak: boolean): void {
  const tokens = rowTokens(b)
  target.requests += b.count
  target.input += b.input
  target.cacheRead += b.cacheRead
  target.cacheWrite += b.cacheWrite
  target.output += b.output
  target.reasoning += b.reasoning
  target.tokens += tokens
  target.cost += cost
  if (peak) {
    target.costPeak += cost
    target.tokenPeak += tokens
  } else {
    target.costOff += cost
    target.tokenOff += tokens
  }
}

export function query(entries: readonly SessionEntry[], opts: QueryOptions): QueryResult {
  const { lo, hi } = rangeBounds(opts)
  const totals = { ...emptyBucket(), sessions: 0 }
  const byProject = new Map<string, Bucket>()
  const byModel = new Map<string, Bucket & { provider: string; model: string }>()
  const byDay = new Map<string, Bucket & { day: string }>()
  const byHour = new Map<
    number,
    {
      hour: number
      tokens: number
      cost: number
      tokenPeak: number
      tokenOff: number
      costPeak: number
      costOff: number
    } & Pick<Bucket, 'input' | 'cacheRead' | 'output' | 'reasoning'>
  >()
  // 兜底规则命中的键（tier > 1），按 (provider, model) 收集，保留首次命中顺序
  const fallbackByModel = new Map<string, Set<string>>()
  let since: number | null = null
  const byDepth = { main: emptyBucket(), subagent: emptyBucket() }
  const sessions: Array<{ id: string; meta: SessionMeta } & Bucket> = []
  const unPriced = new Set<string>()
  let failedSessions = 0

  for (const entry of entries) {
    if (entry.status === 'failed') failedSessions += 1
    const sessionAgg = { ...emptyBucket() }
    let bucketsInRange = 0
    for (const b of entry.agg) {
      const t = bucketTime(b.day, b.hour)
      if (t < lo || t >= hi) continue
      const match = matchPriceAt(b.provider, b.model, t, opts.prices)
      const rule = match?.rule
      const record: UsageRecord = {
        time: t,
        session: entry.id,
        provider: b.provider,
        model: b.model,
        input: b.input,
        cacheRead: b.cacheRead,
        output: b.output,
        reasoning: b.reasoning,
        cacheWrite: b.cacheWrite,
      }
      const cost =
        rule === undefined ? 0 : costOf(record, { hit: rule.hit, miss: rule.miss, out: rule.out })
      if (rule === undefined) unPriced.add(formatKey(record))
      const peak = rule !== undefined && rule.hours !== ''
      if (since === null || t < since) since = t
      // 与旧 aggregate.ts 同口径：tier > 1 = 走了 2/3/4 级兜底规则
      if (match !== undefined && match.tier > 1 && rule !== undefined) {
        const key = b.provider + SEP_MODEL + b.model
        const set = fallbackByModel.get(key) ?? new Set<string>()
        set.add(formatKey(rule))
        fallbackByModel.set(key, set)
      }

      addBucket(totals, b, cost, peak)
      addBucket(sessionAgg, b, cost, peak)
      addBucket(entry.meta.isSubagent ? byDepth.subagent : byDepth.main, b, cost, peak)
      bucketsInRange += 1

      const pk = entry.meta.cwd ?? '(no cwd)'
      const pb = byProject.get(pk) ?? emptyBucket()
      addBucket(pb, b, cost, peak)
      byProject.set(pk, pb)

      const mk = b.provider + '/' + b.model
      const mb = byModel.get(mk) ?? { provider: b.provider, model: b.model, ...emptyBucket() }
      addBucket(mb, b, cost, peak)
      byModel.set(mk, mb)

      const db = byDay.get(b.day) ?? { day: b.day, ...emptyBucket() }
      addBucket(db, b, cost, peak)
      byDay.set(b.day, db)

      const hb = byHour.get(b.hour) ?? {
        hour: b.hour,
        tokens: 0,
        cost: 0,
        tokenPeak: 0,
        tokenOff: 0,
        costPeak: 0,
        costOff: 0,
        input: 0,
        cacheRead: 0,
        output: 0,
        reasoning: 0,
      }
      const tokensOfBucket = rowTokens(b)
      hb.tokens += tokensOfBucket
      hb.cost += cost
      // 分量：小时粒度也要（range=today 的趋势图按 token 类型堆叠，只有 tokens 总量堆不出来）
      hb.input += b.input
      hb.cacheRead += b.cacheRead
      hb.output += b.output
      hb.reasoning += b.reasoning
      if (peak) {
        hb.tokenPeak += tokensOfBucket
        hb.costPeak += cost
      } else {
        hb.tokenOff += tokensOfBucket
        hb.costOff += cost
      }
      byHour.set(b.hour, hb)
    }
    if (bucketsInRange > 0) {
      totals.sessions += 1
      sessions.push({ id: entry.id, meta: entry.meta, ...sessionAgg })
    }
  }

  const hourly: QueryResult['hourly'] = []
  for (let h = 0; h < 24; h++) {
    hourly.push(
      byHour.get(h) ?? {
        hour: h,
        tokens: 0,
        cost: 0,
        tokenPeak: 0,
        tokenOff: 0,
        costPeak: 0,
        costOff: 0,
        input: 0,
        cacheRead: 0,
        output: 0,
        reasoning: 0,
      },
    )
  }

  const byModelList = [...byModel.values()].map((m) => {
    const set = fallbackByModel.get(m.provider + SEP_MODEL + m.model)
    return set === undefined || set.size === 0 ? m : { ...m, fallback: [...set] }
  })

  return {
    totals,
    byProject: [...byProject.entries()].map(([cwd, b]) => ({ cwd, ...b })),
    byDepth,
    byModel: byModelList.sort((a, b) => b.cost - a.cost),
    daily: [...byDay.values()].sort((a, b) => (a.day < b.day ? -1 : 1)),
    hourly,
    sessions: sessions.sort((a, b) => b.tokens - a.tokens),
    meta: {
      unPricedModels: [...unPriced].sort(),
      failedSessions,
      degraded: opts.degraded === true,
      enabled: opts.enabled !== false,
      since,
    },
  }
}
