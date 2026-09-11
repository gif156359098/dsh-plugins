import { describe, expect, it } from 'vitest'
import {
  ALL_DAYS_MASK,
  canonicalDays,
  canonicalHours,
  formatKey,
  isPeakHour,
  parseDays,
  parseKey,
  parsePeakWindows,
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
