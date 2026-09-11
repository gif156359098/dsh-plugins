import { describe, expect, it } from 'vitest'
import { summarize, localDayKey, type Range } from '../src/aggregate'
import { DEFAULT_PRICES, type PriceRule, type UsageRecord } from '../src/pricing'

// now = 2026-08-14 15:00 local. Use a fixed Date so tests are tz-stable.
const NOW = new Date(2026, 7, 14, 15, 0, 0).getTime()

const rec = (over: Partial<UsageRecord> & { time: number }): UsageRecord => ({
  session: 's1',
  provider: 'deepseek',
  model: 'deepseek-v4-flash',
  input: 1_000_000,
  cacheRead: 0,
  output: 0,
  reasoning: 0,
  cacheWrite: 0,
  ...over,
})

const opts = {
  range: 'all' as Range,
  now: NOW,
  prices: DEFAULT_PRICES,
  enabled: true,
  corruptedCount: 0,
}

describe('localDayKey', () => {
  it('formats local calendar day', () => {
    expect(localDayKey(new Date(2026, 7, 14, 23, 30).getTime())).toBe('2026-08-14')
    expect(localDayKey(new Date(2026, 0, 5).getTime())).toBe('2026-01-05')
  })
})

describe('summarize', () => {
  it('aggregates totals with peak/off split (15:00 local is peak)', () => {
    const s = summarize([rec({ time: NOW, input: 2_000_000, output: 1_000_000 })], opts)
    expect(s.totals.requests).toBe(1)
    expect(s.totals.inputMiss).toBe(2_000_000)
    expect(s.totals.output).toBe(1_000_000)
    expect(s.totals.tokens).toBe(3_000_000)
    // flash peak: miss 3.0, out 9.0 per 1M
    expect(s.totals.costPeak).toBeCloseTo(2 * 3.0 + 1 * 9.0)
    expect(s.totals.costOff).toBe(0)
    expect(s.totals.cost).toBeCloseTo(15)
    expect(s.totals.models).toBe(1)
  })
  // dsh-llm TokenUsage 官方语义：inputTokens 是纯未命中；命中在 cacheReadTokens。
  it('treats inputTokens as uncached-only (official TokenUsage semantics)', () => {
    const s = summarize(
      [rec({ time: NOW, input: 1_000_000, cacheRead: 2_000_000, output: 500_000 })],
      opts,
    )
    expect(s.totals.inputHit).toBe(2_000_000)
    expect(s.totals.inputMiss).toBe(1_000_000)
    expect(s.totals.output).toBe(500_000)
    // billed input = input + cacheRead + cacheWrite → tokens = 3.5M
    expect(s.totals.tokens).toBe(3_500_000)
    const m = s.byModel[0]
    expect(m.inputMiss).toBe(1_000_000)
    expect(m.tokens).toBe(3_500_000)
  })
  // Task 1: tokenPeak/tokenOff 拆分（与费用同源，按命中规则是否带时段记账）
  it('splits tokens by peak/off in daily and hourly rows', () => {
    const peak = rec({
      time: new Date(2026, 7, 14, 10, 0).getTime(),
      input: 1_000_000,
      cacheRead: 2_000_000,
      output: 500_000,
    })
    const off = rec({ time: new Date(2026, 7, 14, 20, 0).getTime(), input: 1_000_000 })
    const s = summarize([peak, off], { ...opts, range: 'today' })
    const d = s.daily.find((r) => r.day === '2026-08-14')!
    expect(d.tokens).toBe(3_500_000 + 1_000_000)
    expect(d.tokenPeak).toBe(3_500_000)
    expect(d.tokenOff).toBe(1_000_000)
    expect(d.tokenPeak + d.tokenOff).toBe(d.tokens)
    const h10 = s.hourly.find((r) => r.hour === 10)!
    expect(h10.tokenPeak).toBe(3_500_000)
    expect(h10.tokenOff).toBe(0)
    const h20 = s.hourly.find((r) => r.hour === 20)!
    expect(h20.tokenPeak).toBe(0)
    expect(h20.tokenOff).toBe(1_000_000)
    expect(h20.tokenPeak + h20.tokenOff).toBe(h20.tokens)
  })
  it('zero-fills tokenPeak/tokenOff in empty hourly and daily buckets', () => {
    const s = summarize([], { ...opts, range: 'today' })
    expect(s.hourly.length).toBe(24)
    for (const h of s.hourly) {
      expect(h.tokenPeak).toBe(0)
      expect(h.tokenOff).toBe(0)
    }
    const s7 = summarize([], { ...opts, range: '7d' })
    for (const d of s7.daily) {
      expect(d.tokenPeak).toBe(0)
      expect(d.tokenOff).toBe(0)
    }
  })
  it('splits costs by peak window using each record hour', () => {
    const peak = rec({ time: new Date(2026, 7, 14, 10, 0).getTime(), input: 1_000_000 })
    const off = rec({ time: new Date(2026, 7, 14, 20, 0).getTime(), input: 1_000_000 })
    const s = summarize([peak, off], opts)
    expect(s.totals.costPeak).toBeCloseTo(3.0)
    expect(s.totals.costOff).toBeCloseTo(1.5)
  })
  // 官方 2026-08-23 起：周六/周日全天按闲时价，不再区分峰谷
  it('bills weekend peak-hour requests at off-peak rates', () => {
    const sat = rec({ time: new Date(2026, 7, 15, 10, 0).getTime(), input: 1_000_000 })
    const sun = rec({ time: new Date(2026, 7, 16, 15, 0).getTime(), input: 1_000_000 })
    const s = summarize([sat, sun], opts)
    expect(s.totals.costPeak).toBe(0)
    expect(s.totals.costOff).toBeCloseTo(1.5 + 1.5)
    const satRow = s.daily.find((r) => r.day === '2026-08-15')!
    expect(satRow.tokenPeak).toBe(0)
    expect(satRow.tokenOff).toBe(1_000_000)
    expect(satRow.costPeak).toBe(0)
    expect(satRow.costOff).toBeCloseTo(1.5)
  })
  it('filters by range and fills zero days', () => {
    const old = rec({ time: new Date(2026, 7, 1).getTime() })
    const s7 = summarize([old], { ...opts, range: '7d' })
    expect(s7.totals.requests).toBe(0)
    expect(s7.daily.length).toBe(7)
    expect(s7.daily[6].day).toBe('2026-08-14')
    expect(s7.daily[0].day).toBe('2026-08-08')
  })
  it('builds 24 hourly buckets for today', () => {
    const s = summarize([], { ...opts, range: 'today' })
    expect(s.hourly.length).toBe(24)
    expect(s.hourly[15].hour).toBe(15)
  })
  it('groups by model and lists unPricedModels', () => {
    const rows = [
      rec({ time: NOW, model: 'deepseek-v4-flash' }),
      rec({ time: NOW, model: 'some-other-model' }),
    ]
    const s = summarize(rows, opts)
    expect(s.byModel.map((m) => m.model)).toEqual(['deepseek-v4-flash', 'some-other-model'])
    // Task 5：未定价标识升级为复合键 provider/model（两个模型同属 deepseek 供应商）
    expect(s.meta.unPricedModels).toEqual(['deepseek/some-other-model'])
    expect(s.byModel[1].cost).toBe(0)
    expect(s.totals.providers).toBe(1)
  })
  it('passes meta through', () => {
    const s = summarize([], { ...opts, enabled: false, corruptedCount: 3 })
    expect(s.meta.enabled).toBe(false)
    expect(s.meta.corruptedCount).toBe(3)
    expect(s.meta.since).toBeNull()
  })
  it('computes meta.since ledger-wide, not from range-filtered records', () => {
    const old = rec({ time: new Date(2026, 7, 1).getTime() })
    const s7 = summarize([old], { ...opts, range: '7d' })
    expect(s7.totals.requests).toBe(0)
    expect(s7.meta.since).toBe(old.time)
  })
  it('surfaces writeFailures in meta (defaults to 0)', () => {
    const s = summarize([], { ...opts, writeFailures: 4 })
    expect(s.meta.writeFailures).toBe(4)
    expect(summarize([], opts).meta.writeFailures).toBe(0)
  })
})

// Task 5：provider 感知聚合。文件顶部的 rec/opts 是 deepseek 单供应商夹具，
// 本组用例需要「同名模型跨供应商」与 uino 场景，故另立一组夹具（默认 uino / m）。
const pRec = (over: Partial<UsageRecord>): UsageRecord => ({
  time: new Date(2026, 8, 14, 10, 0, 0).getTime(),
  session: 's',
  provider: 'uino',
  model: 'm',
  input: 1_000_000,
  cacheRead: 0,
  output: 0,
  reasoning: 0,
  cacheWrite: 0,
  ...over,
})

const pOpts = (prices: PriceRule[]) => ({
  range: 'all' as const,
  now: pRec({}).time,
  prices,
  enabled: true,
  corruptedCount: 0,
})

describe('summarize (provider, model)', () => {
  it('同名模型按 provider 分成两行', () => {
    const s = summarize(
      [pRec({ provider: 'a' }), pRec({ provider: 'b' })],
      pOpts([{ provider: '', model: 'm', days: 'daily', hours: '', hit: 0, miss: 2, out: 0 }]),
    )
    expect(s.byModel).toHaveLength(2)
    expect(s.byModel.map((m) => m.provider).sort()).toEqual(['a', 'b'])
    expect(s.totals.providers).toBe(2)
    expect(s.totals.models).toBe(2)
  })

  it('精确命中不记 fallback，兜底命中记录规则键', () => {
    const prices: PriceRule[] = [
      { provider: 'uino', model: 'm', days: 'daily', hours: '', hit: 0, miss: 1, out: 0 },
      { provider: 'uino', model: '*', days: 'daily', hours: '', hit: 0, miss: 9, out: 0 },
    ]
    expect(summarize([pRec({})], pOpts(prices)).byModel[0].fallback).toBeUndefined()
    expect(summarize([pRec({ model: 'other' })], pOpts(prices)).byModel[0].fallback).toEqual([
      'uino/*',
    ])
  })

  it('fallback 按首次命中顺序去重（非字典序）', () => {
    const prices: PriceRule[] = [
      { provider: 'uino', model: '*', days: 'weekday', hours: '9-12', hit: 0, miss: 1, out: 0 },
      { provider: '', model: '*', days: 'daily', hours: '', hit: 0, miss: 2, out: 0 },
    ]
    // 同属 uino/other 一行：10:00 的记录命中 2 级 uino/*，20:00 的记录（该规则时段不适用）
    // 落到 4 级全局兜底 *；字典序 ['*','uino/*'] 与首次命中顺序不同，故可锁死保序语义。
    const off = pRec({ model: 'other', time: new Date(2026, 8, 14, 20, 0, 0).getTime() })
    const row = summarize([pRec({ model: 'other' }), off], pOpts(prices)).byModel[0]
    expect(row.fallback).toEqual(['uino/*', '*'])
  })

  it('未定价模型用复合标识', () => {
    const s = summarize([pRec({ provider: 'uino', model: 'nope' })], pOpts([]))
    expect(s.meta.unPricedModels).toEqual(['uino/nope'])
  })
})
