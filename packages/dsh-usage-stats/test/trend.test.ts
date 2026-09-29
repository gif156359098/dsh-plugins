import { describe, expect, it } from 'vitest'
import { buildTrend, buildTrendHourly, maxTotal, segmentRatio } from '../src/client/viz/trend-model'

const row = (over: Record<string, unknown> = {}) =>
  ({
    day: '2026-09-01',
    requests: 1,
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
    ...over,
  }) as never

describe('buildTrend（P3 Task 3）', () => {
  it('tokens 口径按 token 类型分段', () => {
    const r = buildTrend([row({ input: 10, cacheRead: 20, output: 30, reasoning: 40 })], 'tokens')
    expect(r[0].segments.map((s) => s.key)).toEqual(['input', 'cache', 'output', 'reasoning'])
    expect(r[0].total).toBe(100)
  })

  it('cost 口径按峰谷分段', () => {
    const r = buildTrend([row({ costPeak: 3, costOff: 1.5 })], 'cost')
    expect(r[0].segments.map((s) => s.key)).toEqual(['peak', 'off'])
    expect(r[0].total).toBeCloseTo(4.5, 10)
  })

  it('值为 0 的段不出现（避免幽灵段污染 tooltip）', () => {
    const r = buildTrend([row({ input: 10, cacheRead: 0, output: 0, reasoning: 0 })], 'tokens')
    expect(r[0].segments).toEqual([{ key: 'input', value: 10 }])
  })

  it('空输入 → 空数组（不是 undefined 也不是单根空柱）', () => {
    expect(buildTrend([], 'tokens')).toEqual([])
  })

  it('X 轴日期原样保留、顺序不变（宿主已按日排序）', () => {
    const r = buildTrend([row({ day: '2026-09-01' }), row({ day: '2026-09-03' })], 'tokens')
    expect(r.map((b) => b.day)).toEqual(['2026-09-01', '2026-09-03'])
  })

  it('全 0 时 total 为 0，且 ratio 不产生 NaN', () => {
    const r = buildTrend([row()], 'tokens')
    expect(r[0].total).toBe(0)
    const max = maxTotal(r)
    expect(max).toBe(0)
    expect(segmentRatio(0, max)).toBe(0)
    expect(Number.isNaN(segmentRatio(5, max))).toBe(false)
  })

  it('buildTrendHourly：24 根柱、键补零、按 token 类型分段', () => {
    const hours = Array.from({ length: 24 }, (_, hour) => ({
      hour,
      tokens: 0,
      cost: 0,
      tokenPeak: 0,
      tokenOff: 0,
      costPeak: 0,
      costOff: 0,
      input: hour === 9 ? 100 : 0,
      cacheRead: hour === 9 ? 900 : 0,
      cacheWrite: 0,
      output: 0,
      reasoning: 0,
      requests: 0,
    })) as never
    const r = buildTrendHourly(hours, 'tokens')
    expect(r).toHaveLength(24)
    expect(r[0].day).toBe('00')
    expect(r[23].day).toBe('23')
    expect(r[9].total).toBe(1000)
    expect(r[9].segments.map((s) => s.key)).toEqual(['input', 'cache'])
    // 没数据的小时不给段（否则 24 根柱里 23 根是幽灵）
    expect(r[0].segments).toEqual([])
    expect(r[0].total).toBe(0)
  })

  it('buildTrendHourly：宿主未提供分量字段时退回峰谷分段（版本错配兜底）', () => {
    // client 半热更 / host 半要重启，中间宿主发来的 hourly 没有 input 等字段
    const hours = Array.from({ length: 24 }, (_, hour) => ({
      hour,
      tokens: hour === 9 ? 1000 : 0,
      cost: hour === 9 ? 5 : 0,
      tokenPeak: hour === 9 ? 1000 : 0,
      tokenOff: 0,
      costPeak: hour === 9 ? 5 : 0,
      costOff: 0,
    })) as never
    const r = buildTrendHourly(hours, 'tokens')
    // token 口径的兜底必须取 tokenPeak/tokenOff（不是 costPeak —— 口径要跟着 metric 走）
    expect(r[9].segments.map((s) => s.key)).toEqual(['peak'])
    expect(r[9].total).toBe(1000)
    expect(r[0].segments).toEqual([])
    // cost 口径走 costPeak/costOff
    expect(buildTrendHourly(hours, 'cost')[9].total).toBe(5)
  })

  it('maxTotal 取最大桶；segmentRatio 夹到 0..1 且对非法输入退化为 0', () => {
    const r = buildTrend([row({ input: 5 }), row({ input: 50 })], 'tokens')
    const max = maxTotal(r)
    expect(max).toBe(50)
    expect(segmentRatio(50, max)).toBe(1)
    expect(segmentRatio(25, max)).toBeCloseTo(0.5, 10)
    expect(segmentRatio(999, max)).toBe(1)
    expect(segmentRatio(5, Number.NaN)).toBe(0)
    expect(segmentRatio(5, -1)).toBe(0)
  })
})
