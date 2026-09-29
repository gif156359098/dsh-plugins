import { describe, expect, it } from 'vitest'
import { query } from '../src/query'
import type { SessionEntry } from '../src/model'
import type { PriceRule } from '../src/pricing'

const PRICES: PriceRule[] = [
  { provider: '', model: 'm', days: 'daily', hours: '', hit: 1, miss: 10, out: 100 },
]

function bucket(
  day: string,
  hour: number,
  provider: string,
  model: string,
  input: number,
  count = 1,
) {
  return {
    day,
    hour,
    provider,
    model,
    input,
    cacheRead: 0,
    cacheWrite: 0,
    output: 0,
    reasoning: 0,
    count,
  }
}

function entry(id: string, over: Partial<SessionEntry> = {}): SessionEntry {
  return {
    id,
    fingerprint: 'fp-' + id,
    sizeBytes: 1,
    captureEpoch: 1,
    status: 'indexed',
    meta: { createdAt: 0, depth: 0, isSubagent: false, cwd: '/p' },
    agg: [],
    inheritedRows: 0,
    warnings: 0,
    ...over,
  }
}

const NOW = new Date(2026, 8, 29, 12, 0, 0).getTime()
const TODAY = '2026-09-29'
const OLD = '2026-08-01'

describe('query 维度与范围', () => {
  const entries = [
    entry('main', {
      agg: [bucket(OLD, 3, 'p', 'm', 1000)],
      meta: { createdAt: 0, depth: 0, isSubagent: false, cwd: '/proj-a' },
    }),
    entry('sub', {
      agg: [bucket(TODAY, 9, 'p', 'm', 10), bucket(TODAY, 9, 'q', 'm', 20)],
      meta: { createdAt: 0, depth: 1, isSubagent: true, cwd: '/proj-b', parentSession: 'main' },
    }),
  ]

  it('totals 合并主子代理（Q2 决策）', () => {
    const r = query(entries, { range: 'all', now: NOW, prices: PRICES })
    expect(r.totals.requests).toBe(3)
    expect(r.totals.input).toBe(1030)
    expect(r.totals.sessions).toBe(2)
  })

  it('byDepth 拆分主 / 子', () => {
    const r = query(entries, { range: 'all', now: NOW, prices: PRICES })
    expect(r.byDepth.main.input).toBe(1000)
    expect(r.byDepth.subagent.input).toBe(30)
  })

  it('byProject 按 cwd 分组', () => {
    const r = query(entries, { range: 'all', now: NOW, prices: PRICES })
    expect(r.byProject.find((x) => x.cwd === '/proj-a')?.input).toBe(1000)
    expect(r.byProject.find((x) => x.cwd === '/proj-b')?.input).toBe(30)
  })

  it('range=today 只含今日桶', () => {
    const r = query(entries, { range: 'today', now: NOW, prices: PRICES })
    expect(r.totals.input).toBe(30)
  })

  it('cost 按价格表算（miss 10/百万）', () => {
    const r = query(entries, { range: 'all', now: NOW, prices: PRICES })
    expect(r.totals.cost).toBeCloseTo((1030 / 1e6) * 10, 10)
  })

  it('sessions 列表带 meta 与归属链', () => {
    const r = query(entries, { range: 'all', now: NOW, prices: PRICES })
    const sub = r.sessions.find((s) => s.id === 'sub')
    expect(sub?.meta.isSubagent).toBe(true)
    expect(sub?.meta.parentSession).toBe('main')
  })

  it('failed 会话计入 meta 且不进 totals', () => {
    const withFailed = [
      ...entries,
      entry('bad', { status: 'failed', failReason: 'corrupt', agg: [] }),
    ]
    const r = query(withFailed, { range: 'all', now: NOW, prices: PRICES })
    expect(r.meta.failedSessions).toBe(1)
    expect(r.totals.input).toBe(1030)
  })

  it('未定价组合进入 meta.unPricedModels', () => {
    const r = query([entry('x', { agg: [bucket(TODAY, 1, 'unknown', 'nope', 5)] })], {
      range: 'all',
      now: NOW,
      prices: PRICES,
    })
    // formatKey 的确切格式由 pricing.ts 决定，这里只钉"进入了未定价集合"
    expect(r.meta.unPricedModels).toHaveLength(1)
    expect(r.meta.unPricedModels[0]).toContain('unknown')
  })

  it('custom 的 from > to ⇒ 空结果而不是全量', () => {
    const r = query(entries, {
      range: 'custom',
      now: NOW,
      prices: PRICES,
      from: NOW,
      to: NOW - 1000,
    })
    expect(r.totals.requests).toBe(0)
  })

  it('retentionDays 只过滤显示，不改动传入的 entries', () => {
    const r = query(entries, { range: 'all', now: NOW, prices: PRICES, retentionDays: 1 })
    expect(r.totals.input).toBe(30)
    expect(entries[0].agg).toHaveLength(1)
  })

  it('hourly 恒为 24 项，无数据的时段为 0', () => {
    const r = query(entries, { range: 'all', now: NOW, prices: PRICES })
    expect(r.hourly).toHaveLength(24)
    expect(r.hourly[3].tokens).toBe(1000)
    expect(r.hourly[9].tokens).toBe(30)
    expect(r.hourly[0].tokens).toBe(0)
  })
})

describe('峰谷拆分（价格规则 hours 非空 = 高峰，spec §9 / P2 Task 1）', () => {
  const PEAK: PriceRule[] = [
    { provider: '', model: 'm', days: 'daily', hours: '9-12', hit: 1, miss: 10, out: 100 },
    { provider: '', model: 'm', days: 'daily', hours: '', hit: 0.5, miss: 5, out: 50 },
  ]

  it('时段内计高峰、时段外计闲时', () => {
    const e = entry('x', {
      agg: [bucket('2026-09-29', 10, 'p', 'm', 1000), bucket('2026-09-29', 3, 'p', 'm', 2000)],
    })
    const r = query([e], { range: 'all', now: NOW, prices: PEAK })
    expect(r.totals.tokenPeak).toBe(1000)
    expect(r.totals.tokenOff).toBe(2000)
    expect(r.totals.costPeak).toBeCloseTo((1000 / 1e6) * 10, 10)
    expect(r.totals.costOff).toBeCloseTo((2000 / 1e6) * 5, 10)
    expect(r.totals.cost).toBeCloseTo(r.totals.costPeak + r.totals.costOff, 10)
  })

  it('只有全天兜底规则（hours 为空）时全部归闲时，不误判高峰', () => {
    const r = query([entry('x', { agg: [bucket('2026-09-29', 10, 'p', 'm', 500)] })], {
      range: 'all',
      now: NOW,
      prices: PRICES,
    })
    expect(r.totals.tokenPeak).toBe(0)
    expect(r.totals.tokenOff).toBe(500)
  })

  it('未定价组合：token 仍计入闲时，但费用不进任何一边', () => {
    const r = query([entry('x', { agg: [bucket('2026-09-29', 10, 'nope', 'nope', 500)] })], {
      range: 'all',
      now: NOW,
      prices: PRICES,
    })
    expect(r.totals.costPeak).toBe(0)
    expect(r.totals.costOff).toBe(0)
    expect(r.totals.tokenOff).toBe(500)
  })

  it('byModel / byProject / daily 也带峰谷拆分', () => {
    const e = entry('x', {
      agg: [bucket('2026-09-29', 10, 'p', 'm', 1000), bucket('2026-09-29', 3, 'p', 'm', 2000)],
    })
    const r = query([e], { range: 'all', now: NOW, prices: PEAK })
    expect(r.byModel[0].tokenPeak).toBe(1000)
    expect(r.byModel[0].tokenOff).toBe(2000)
    expect(r.byProject[0].costPeak).toBeCloseTo((1000 / 1e6) * 10, 10)
    expect(r.daily[0].tokenPeak).toBe(1000)
  })
})
