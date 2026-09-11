import { describe, expect, it } from 'vitest'
import {
  ALL_DAYS_MASK,
  canonicalDays,
  canonicalHours,
  formatKey,
  isPeakHour,
  matchPriceAt,
  normalizeRule,
  parseDays,
  parseKey,
  parsePeakWindows,
  parsePriceLine,
  parsePriceLines,
  parsePriceLinesDetailed,
  serializePriceLines,
  type PriceRule,
} from '../src/shared/price-rules'

describe('parseKey', () => {
  it('把首个斜杠前的部分当作 provider', () => {
    expect(parseKey('uino/gpt-5.6-terra')).toEqual({ provider: 'uino', model: 'gpt-5.6-terra' })
  })

  it('模型名自带斜杠时只按首个斜杠分割', () => {
    expect(parseKey('openrouter/deepseek/deepseek-chat')).toEqual({
      provider: 'openrouter',
      model: 'deepseek/deepseek-chat',
    })
  })

  it('无斜杠 = 跨供应商兜底', () => {
    expect(parseKey('gpt-5.6-terra')).toEqual({ provider: '', model: 'gpt-5.6-terra' })
  })

  it('归一化 */ 前缀写法', () => {
    expect(parseKey('*/gpt-5.6-terra')).toEqual({ provider: '', model: 'gpt-5.6-terra' })
  })

  it('星号是全局兜底', () => {
    expect(parseKey('*')).toEqual({ provider: '', model: '*' })
  })

  it('拒绝非法键', () => {
    expect(parseKey('')).toBeNull()
    expect(parseKey('/model')).toBeNull()
    expect(parseKey('uino/')).toBeNull()
    expect(parseKey('ui no/model')).toBeNull()
    expect(parseKey('uino/g pt')).toBeNull()
  })
})

describe('formatKey', () => {
  it('无 provider 时只输出模型名', () => {
    expect(formatKey({ provider: '', model: 'gpt-5.6-terra' })).toBe('gpt-5.6-terra')
  })

  it('有 provider 时输出复合标识', () => {
    expect(formatKey({ provider: 'uino', model: 'gpt-5.6-terra' })).toBe('uino/gpt-5.6-terra')
  })
})

describe('days', () => {
  it('解析常用标记', () => {
    expect(parseDays('daily')).toBe(ALL_DAYS_MASK)
    expect(parseDays('weekday')).toBe(0b0011111)
    expect(parseDays('weekend')).toBe(0b1110000)
    expect(parseDays('mon-fri,sat')).toBe(0b0111111)
  })

  it('拒绝非法标记', () => {
    expect(parseDays('')).toBeNull()
    expect(parseDays('funday')).toBeNull()
    expect(parseDays('fri-mon')).toBeNull()
  })

  it('规范化回文本', () => {
    expect(canonicalDays(ALL_DAYS_MASK)).toBe('daily')
    expect(canonicalDays(0b0011111)).toBe('weekday')
    expect(canonicalDays(0b1110000)).toBe('weekend')
    expect(canonicalDays(0b0100001 & ALL_DAYS_MASK)).toBe('mon,sat')
  })
})

describe('hours', () => {
  it('解析与规范化时段', () => {
    expect(canonicalHours('14-18,9-12')).toBe('9-12,14-18')
    expect(canonicalHours('')).toBe('')
    expect(parsePeakWindows('9-12,14-18')).toEqual([
      [9, 12],
      [14, 18],
    ])
  })

  it('拒绝非法时段', () => {
    expect(parsePeakWindows('12-9')).toBeNull()
    expect(parsePeakWindows('9-25')).toBeNull()
    expect(parsePeakWindows('abc')).toBeNull()
  })

  it('判断小时是否落在窗口内（半开区间）', () => {
    const windows = parsePeakWindows('9-12')!
    expect(isPeakHour(9, windows)).toBe(true)
    expect(isPeakHour(11, windows)).toBe(true)
    expect(isPeakHour(12, windows)).toBe(false)
  })
})

const rule = (p: Partial<PriceRule>): PriceRule => ({
  provider: '',
  model: 'm',
  days: 'daily',
  hours: '',
  hit: 1,
  miss: 2,
  out: 3,
  ...p,
})

// 2026-09-14 是周一，本地时区 10:00 落在一周的 bit0、9-12 窗口内
const MONDAY_10 = new Date(2026, 8, 14, 10, 0, 0).getTime()

describe('matchPriceAt 四级优先级', () => {
  it('级别 1：provider/model 精确', () => {
    const prices = [rule({ provider: 'uino', model: 'm', miss: 10 })]
    expect(matchPriceAt('uino', 'm', MONDAY_10, prices)).toEqual({
      rule: prices[0],
      tier: 1,
    })
  })

  it('级别 2：provider/* 供应商默认价', () => {
    const prices = [rule({ provider: 'uino', model: '*', miss: 20 })]
    expect(matchPriceAt('uino', 'm', MONDAY_10, prices)?.tier).toBe(2)
  })

  it('级别 3：裸 model 跨供应商兜底', () => {
    const prices = [rule({ model: 'm', miss: 30 })]
    expect(matchPriceAt('uino', 'm', MONDAY_10, prices)?.tier).toBe(3)
  })

  it('级别 4：* 全局兜底', () => {
    const prices = [rule({ model: '*', miss: 40 })]
    expect(matchPriceAt('uino', 'm', MONDAY_10, prices)?.tier).toBe(4)
  })

  it('级别优先于时间具体度', () => {
    const prices = [
      rule({ provider: 'uino', model: '*', days: 'daily', hours: '', miss: 20 }),
      rule({ model: 'm', days: 'weekday', hours: '9-12', miss: 30 }),
    ]
    expect(matchPriceAt('uino', 'm', MONDAY_10, prices)?.rule.miss).toBe(20)
  })

  it('同级别内取时间最具体者', () => {
    const prices = [
      rule({ model: 'm', days: 'daily', hours: '', miss: 1 }),
      rule({ model: 'm', days: 'weekday', hours: '9-12', miss: 2 }),
      rule({ model: 'm', days: 'weekday', hours: '', miss: 3 }),
    ]
    expect(matchPriceAt('uino', 'm', MONDAY_10, prices)?.rule.miss).toBe(2)
  })

  it('同级别同具体度取数组靠前者', () => {
    const prices = [
      rule({ model: 'm', days: 'daily', hours: '', miss: 1 }),
      rule({ model: 'm', days: 'daily', hours: '', miss: 2 }),
    ]
    expect(matchPriceAt('uino', 'm', MONDAY_10, prices)?.rule.miss).toBe(1)
  })

  it('大小写敏感', () => {
    const prices = [rule({ model: 'DeepSeek-V4-Flash', miss: 5 })]
    expect(matchPriceAt('uino', 'deepseek-v4-flash', MONDAY_10, prices)).toBeUndefined()
  })

  it('时间不命中任何规则时返回 undefined', () => {
    const prices = [rule({ model: 'm', days: 'sat', hours: '' })]
    expect(matchPriceAt('uino', 'm', MONDAY_10, prices)).toBeUndefined()
  })
})

describe('normalizeRule', () => {
  it('缺 provider 字段视为跨供应商兜底', () => {
    expect(
      normalizeRule({ model: 'm', days: 'daily', hours: '', hit: 1, miss: 2, out: 3 }),
    ).toEqual({
      provider: '',
      model: 'm',
      days: 'daily',
      hours: '',
      hit: 1,
      miss: 2,
      out: 3,
    })
  })

  it('保留 provider 并规范化 days/hours', () => {
    expect(
      normalizeRule({
        provider: 'uino',
        model: 'deepseek/deepseek-chat',
        days: 'mon-fri',
        hours: '14-18,9-12',
        hit: 1,
        miss: 2,
        out: 3,
      }),
    ).toEqual({
      provider: 'uino',
      model: 'deepseek/deepseek-chat',
      days: 'weekday',
      hours: '9-12,14-18',
      hit: 1,
      miss: 2,
      out: 3,
    })
  })

  it('provider 含斜杠或空白时判非法', () => {
    expect(
      normalizeRule({
        provider: 'a/b',
        model: 'm',
        days: 'daily',
        hours: '',
        hit: 1,
        miss: 2,
        out: 3,
      }),
    ).toBeNull()
    expect(
      normalizeRule({
        provider: 'a b',
        model: 'm',
        days: 'daily',
        hours: '',
        hit: 1,
        miss: 2,
        out: 3,
      }),
    ).toBeNull()
  })

  it('丢弃非法条目', () => {
    expect(normalizeRule(null)).toBeNull()
    expect(
      normalizeRule({ model: '', days: 'daily', hours: '', hit: 1, miss: 2, out: 3 }),
    ).toBeNull()
    expect(
      normalizeRule({ model: 'm', days: 'funday', hours: '', hit: 1, miss: 2, out: 3 }),
    ).toBeNull()
    expect(
      normalizeRule({ model: 'm', days: 'daily', hours: '12-9', hit: 1, miss: 2, out: 3 }),
    ).toBeNull()
    expect(
      normalizeRule({ model: 'm', days: 'daily', hours: '', hit: -1, miss: 2, out: 3 }),
    ).toBeNull()
  })
})

describe('文本行解析', () => {
  it('解析带 provider 前缀的行', () => {
    expect(parsePriceLine('uino/gpt-5.6-terra daily 3 15 45')).toEqual({
      provider: 'uino',
      model: 'gpt-5.6-terra',
      days: 'daily',
      hours: '',
      hit: 3,
      miss: 15,
      out: 45,
    })
  })

  it('解析供应商默认价行（uino/*）', () => {
    expect(parsePriceLine('uino/* daily 0.5 2 6')).toEqual({
      provider: 'uino',
      model: '*',
      days: 'daily',
      hours: '',
      hit: 0.5,
      miss: 2,
      out: 6,
    })
  })

  it('解析无 provider 的旧写法（跨供应商兜底）', () => {
    expect(parsePriceLine('deepseek-v4-flash daily 0.05 1.5 4.5')).toEqual({
      provider: '',
      model: 'deepseek-v4-flash',
      days: 'daily',
      hours: '',
      hit: 0.05,
      miss: 1.5,
      out: 4.5,
    })
  })

  it('中段 1 个 token 时按语义消歧（星期 vs 时段）', () => {
    expect(parsePriceLine('m1 weekday 1 2 3')?.days).toBe('weekday')
    expect(parsePriceLine('m1 9-12 1 2 3')).toMatchObject({ days: 'daily', hours: '9-12' })
  })

  it('中段 2 个 token 为星期 + 时段', () => {
    expect(parsePriceLine('m1 weekday 9-12,14-18 1 2 3')).toMatchObject({
      days: 'weekday',
      hours: '9-12,14-18',
    })
  })

  it('模型名带斜杠时按首个斜杠分割', () => {
    expect(parsePriceLine('openrouter/deepseek/deepseek-chat daily 1 2 3')).toMatchObject({
      provider: 'openrouter',
      model: 'deepseek/deepseek-chat',
    })
  })

  it('拒绝非法行', () => {
    expect(parsePriceLine('m')).toBeNull()
    expect(parsePriceLine('m1 daily weekday 9-12 1 2 3')).toBeNull() // 中段 token 过多
    expect(parsePriceLine('m1 daily 1 2 -3')).toBeNull() // 负数
    // 单字符模型名非法（'*' 除外）
    expect(parsePriceLine('x daily 1 2 3')).toBeNull()
  })
})

describe('parsePriceLines / parsePriceLinesDetailed', () => {
  it('整体解析成功', () => {
    const rules = parsePriceLines('m1 daily 1 2 3\nn1 weekday 9-12 4 5 6')
    expect(rules).toHaveLength(2)
  })

  it('任一行非法 → parsePriceLines 返回 null，detailed 给出行号', () => {
    expect(parsePriceLines('m1 daily 1 2 3\nbad line')).toBeNull()
    expect(parsePriceLinesDetailed('m1 daily 1 2 3\nbad line')).toEqual({
      rules: [],
      errors: [{ line: 2, text: 'bad line' }],
    })
  })

  it('空文本 = 空价格表（现状语义）', () => {
    expect(parsePriceLines('')).toEqual([])
    expect(parsePriceLinesDetailed('')).toEqual({ rules: [], errors: [] })
  })
})

describe('serializePriceLines', () => {
  it('省略空时段，往返无损', () => {
    const text = 'uino/* daily 0.5 2 6\nm1 weekday 9-12 1 2 3'
    expect(serializePriceLines(parsePriceLines(text)!)).toBe(text)
  })
})
