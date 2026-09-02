import { describe, expect, it } from 'vitest'
import {
  ALL_DAYS_MASK,
  DEFAULT_PRICES,
  canonicalDays,
  costOf,
  dayMaskAt,
  isPeakHour,
  isPeakTime,
  matchPriceAt,
  parseDays,
  parsePeakWindows,
  type UsageRecord,
} from '../src/pricing'

const rec = (over: Partial<UsageRecord> = {}): UsageRecord => ({
  time: 0,
  session: 's1',
  provider: 'deepseek',
  model: 'deepseek-v4-flash',
  input: 1000,
  cacheRead: 0,
  output: 0,
  reasoning: 0,
  cacheWrite: 0,
  ...over,
})

describe('parsePeakWindows', () => {
  it('parses the official default', () => {
    expect(parsePeakWindows('9-12,14-18')).toEqual([
      [9, 12],
      [14, 18],
    ])
  })
  it('rejects malformed input', () => {
    expect(parsePeakWindows('9-12,14')).toBeNull()
    expect(parsePeakWindows('')).toBeNull()
    expect(parsePeakWindows('12-9')).toBeNull()
    expect(parsePeakWindows('9-25')).toBeNull()
    expect(parsePeakWindows('abc')).toBeNull()
  })
  it('accepts a single window and full day', () => {
    expect(parsePeakWindows('0-24')).toEqual([[0, 24]])
    expect(parsePeakWindows('9-12')).toEqual([[9, 12]])
  })
})

describe('parseDays', () => {
  it('parses aliases', () => {
    expect(parseDays('daily')).toBe(ALL_DAYS_MASK)
    expect(parseDays('weekday')).toBe(0b0011111)
    expect(parseDays('weekend')).toBe(0b1110000)
    expect(parseDays('mon-fri')).toBe(0b0011111)
    expect(parseDays('sat-sun')).toBe(0b1110000)
    expect(parseDays('mon')).toBe(1 << 0)
    expect(parseDays('sun')).toBe(1 << 6)
  })
  it('parses ranges and comma groups', () => {
    expect(parseDays('mon-wed')).toBe(0b0000111)
    expect(parseDays('mon,tue,fri')).toBe((1 << 0) | (1 << 1) | (1 << 4))
    expect(parseDays('mon-fri,sat')).toBe(0b0111111)
  })
  it('is case-insensitive and trims', () => {
    expect(parseDays('  WEEKDAY  ')).toBe(0b0011111)
  })
  it('rejects malformed input', () => {
    expect(parseDays('')).toBeNull()
    expect(parseDays('xyz')).toBeNull()
    expect(parseDays('fri-mon')).toBeNull() // 反向范围
    expect(parseDays('mon,friday')).toBeNull()
    expect(parseDays('mon,,fri')).toBeNull()
    expect(parseDays('mon-')).toBeNull()
  })
})

describe('canonicalDays', () => {
  it('normalizes to the shortest alias', () => {
    expect(canonicalDays(ALL_DAYS_MASK)).toBe('daily')
    expect(canonicalDays(0b0011111)).toBe('weekday')
    expect(canonicalDays(0b1110000)).toBe('weekend')
  })
  it('expands sparse masks to ranges/groups', () => {
    expect(canonicalDays((1 << 0) | (1 << 1) | (1 << 2) | (1 << 4))).toBe('mon-wed,fri')
    expect(canonicalDays((1 << 1) | (1 << 4))).toBe('tue,fri')
  })
})

describe('dayMaskAt', () => {
  // 2026-08-14 周五、08-15 周六、08-16 周日、08-17 周一（本地时区构造）
  it('maps JS weekday to bit0=mon..bit6=sun', () => {
    expect(dayMaskAt(new Date(2026, 7, 17).getTime())).toBe(1 << 0) // Mon
    expect(dayMaskAt(new Date(2026, 7, 14).getTime())).toBe(1 << 4) // Fri
    expect(dayMaskAt(new Date(2026, 7, 15).getTime())).toBe(1 << 5) // Sat
    expect(dayMaskAt(new Date(2026, 7, 16).getTime())).toBe(1 << 6) // Sun
  })
})

describe('matchPriceAt', () => {
  const prices = [
    { model: 'glm-4.5', days: 'daily', hours: '', hit: 1, miss: 2, out: 3 },
    {
      model: 'deepseek-v4-flash',
      days: 'weekday',
      hours: '9-12,14-18',
      hit: 0.1,
      miss: 3.0,
      out: 9.0,
    },
    {
      model: 'deepseek-v4-flash',
      days: 'daily',
      hours: '',
      hit: 0.05,
      miss: 1.5,
      out: 4.5,
    },
  ]
  it('matches the most specific rule (weekday + hours beats daily)', () => {
    // 2026-08-14 周五 10:00 → weekday 9-12 高峰规则
    const p = matchPriceAt('deepseek-v4-flash', new Date(2026, 7, 14, 10).getTime(), prices)
    expect(p?.miss).toBe(3.0)
  })
  it('falls back to daily off-peak on weekends', () => {
    // 2026-08-15 周六 10:00 → daily 兜底
    const p = matchPriceAt('deepseek-v4-flash', new Date(2026, 7, 16, 10).getTime(), prices)
    expect(p?.miss).toBe(1.5)
  })
  it('falls back to daily outside the windows on weekdays', () => {
    // 2026-08-14 周五 20:00 → daily 兜底
    const p = matchPriceAt('deepseek-v4-flash', new Date(2026, 7, 14, 20).getTime(), prices)
    expect(p?.miss).toBe(1.5)
  })
  it('matches plain daily rules for third-party models any time', () => {
    const p = matchPriceAt('glm-4.5', new Date(2026, 7, 16, 23).getTime(), prices)
    expect(p?.out).toBe(3)
    const p2 = matchPriceAt('glm-4.5', new Date(2026, 7, 14, 10).getTime(), prices)
    expect(p2?.hit).toBe(1)
  })
  it('returns undefined for models without any rule', () => {
    expect(matchPriceAt('unknown-model', Date.now(), prices)).toBeUndefined()
  })
  it('ignores invalid rules defensively', () => {
    const bad = [
      { model: 'm-x', days: 'nope', hours: '', hit: 1, miss: 1, out: 1 },
      { model: 'm-x', days: 'daily', hours: 'bad', hit: 1, miss: 1, out: 1 },
    ]
    expect(matchPriceAt('m-x', Date.now(), bad)).toBeUndefined()
  })
})

describe('isPeakHour', () => {
  const w = parsePeakWindows('9-12,14-18')!
  it('marks official peak hours', () => {
    expect(isPeakHour(9, w)).toBe(true)
    expect(isPeakHour(11, w)).toBe(true)
    expect(isPeakHour(14, w)).toBe(true)
    expect(isPeakHour(17, w)).toBe(true)
  })
  it('marks off-peak hours', () => {
    expect(isPeakHour(8, w)).toBe(false)
    expect(isPeakHour(12, w)).toBe(false)
    expect(isPeakHour(13, w)).toBe(false)
    expect(isPeakHour(18, w)).toBe(false)
    expect(isPeakHour(23, w)).toBe(false)
    expect(isPeakHour(0, w)).toBe(false)
  })
})

// 2026-08-14 周五、08-15 周六、08-16 周日、08-17 周一（本地时区构造）
describe('isPeakTime', () => {
  const w = parsePeakWindows('9-12,14-18')!
  it('marks weekday peak hours as peak', () => {
    expect(isPeakTime(new Date(2026, 7, 14, 10, 0).getTime(), w)).toBe(true)
    expect(isPeakTime(new Date(2026, 7, 14, 15, 0).getTime(), w)).toBe(true)
  })
  it('marks weekday off-peak hours as off', () => {
    expect(isPeakTime(new Date(2026, 7, 14, 13, 0).getTime(), w)).toBe(false)
    expect(isPeakTime(new Date(2026, 7, 17, 20, 0).getTime(), w)).toBe(false)
  })
  // 官方 2026-08-23 起：周六、周日全天按闲时价，不再区分峰谷
  it('marks Saturday off-peak all day', () => {
    expect(isPeakTime(new Date(2026, 7, 15, 10, 0).getTime(), w)).toBe(false)
    expect(isPeakTime(new Date(2026, 7, 15, 15, 0).getTime(), w)).toBe(false)
    expect(isPeakTime(new Date(2026, 7, 15, 23, 0).getTime(), w)).toBe(false)
  })
  it('marks Sunday off-peak all day', () => {
    expect(isPeakTime(new Date(2026, 7, 16, 10, 0).getTime(), w)).toBe(false)
    expect(isPeakTime(new Date(2026, 7, 16, 15, 0).getTime(), w)).toBe(false)
  })
})

describe('costOf', () => {
  it('prices cache-miss input at the miss rate', () => {
    const r = rec({ input: 1_000_000, cacheRead: 0 })
    expect(costOf(r, { hit: 0.05, miss: 1.5, out: 4.5 })).toBeCloseTo(1.5)
  })
  // dsh-llm TokenUsage 官方语义：inputTokens 是纯未命中（uncached only），
  // 命中部分单独在 cacheReadTokens。因此即使 cacheRead > input，未命中输入也照常计费。
  it('bills uncached input at the miss rate even when cache hits exist', () => {
    const r = rec({ input: 1_000_000, cacheRead: 1_000_000 })
    expect(costOf(r, { hit: 0.05, miss: 1.5, out: 4.5 })).toBeCloseTo(1.5 + 0.05)
  })
  it('prices output at the out rate (reasoning included, no double count)', () => {
    const r = rec({ input: 0, output: 1_000_000, reasoning: 500_000 })
    expect(costOf(r, { hit: 0.05, miss: 1.5, out: 4.5 })).toBeCloseTo(4.5)
  })
  it('does not bill cache writes by default', () => {
    const r = rec({ input: 0, cacheWrite: 1_000_000 })
    expect(costOf(r, { hit: 0.05, miss: 1.5, out: 4.5 })).toBe(0)
  })
  it('handles partial cache hits (input is uncached-only)', () => {
    const r = rec({ input: 2_000_000, cacheRead: 500_000, output: 500_000 })
    const c = costOf(r, { hit: 0.05, miss: 1.5, out: 4.5 })
    // miss = input 全额（2M），hit = cacheRead（0.5M），out = 0.5M
    expect(c).toBeCloseTo((2e6 / 1e6) * 1.5 + (0.5e6 / 1e6) * 0.05 + (0.5e6 / 1e6) * 4.5)
  })
})

describe('DEFAULT_PRICES', () => {
  it('keeps the official V4 models with a weekday peak rule + daily fallback', () => {
    const models = [...new Set(DEFAULT_PRICES.map((p) => p.model))]
    expect(models).toEqual(['deepseek-v4-flash', 'deepseek-v4-pro', 'deepseek-v4-flash-vision-exp'])
    for (const name of models) {
      const rules = DEFAULT_PRICES.filter((p) => p.model === name)
      expect(rules).toHaveLength(2)
      const peak = rules.find((p) => p.days === 'weekday')
      const off = rules.find((p) => p.days === 'daily')
      expect(peak?.hours).toBe('9-12,14-18')
      expect(off?.hours).toBe('')
      expect(peak?.miss).toBeCloseTo((off?.miss ?? 0) * 2)
      expect(peak?.out).toBeCloseTo((off?.out ?? 0) * 2)
    }
  })
  it('prices vision-exp identically to flash (official price table)', () => {
    const flash = DEFAULT_PRICES.find((p) => p.model === 'deepseek-v4-flash')!
    const vision = DEFAULT_PRICES.find((p) => p.model === 'deepseek-v4-flash-vision-exp')!
    // 两模型各两条规则，逐条对齐
    const flashPeak =
      flash.days === 'weekday'
        ? flash
        : DEFAULT_PRICES.find((p) => p.model === 'deepseek-v4-flash' && p.days === 'weekday')!
    const visionPeak =
      vision.days === 'weekday'
        ? vision
        : DEFAULT_PRICES.find(
            (p) => p.model === 'deepseek-v4-flash-vision-exp' && p.days === 'weekday',
          )!
    expect(visionPeak.hit).toBe(flashPeak.hit)
    expect(visionPeak.miss).toBe(flashPeak.miss)
    expect(visionPeak.out).toBe(flashPeak.out)
    const flashOff = DEFAULT_PRICES.find(
      (p) => p.model === 'deepseek-v4-flash' && p.days === 'daily',
    )!
    const visionOff = DEFAULT_PRICES.find(
      (p) => p.model === 'deepseek-v4-flash-vision-exp' && p.days === 'daily',
    )!
    expect(visionOff.hit).toBe(flashOff.hit)
    expect(visionOff.miss).toBe(flashOff.miss)
    expect(visionOff.out).toBe(flashOff.out)
  })
  it('prices a weekend record at the daily rate (matches legacy off-peak)', () => {
    const p = matchPriceAt(
      'deepseek-v4-flash',
      new Date(2026, 7, 16, 10).getTime(), // 周日 10 点
      DEFAULT_PRICES,
    )
    expect(p?.miss).toBe(1.5)
  })
})
