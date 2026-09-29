import { describe, expect, it } from 'vitest'
import {
  fmtTokens,
  formatCompactYuan,
  formatTokens,
  formatTokensCn,
  formatYuan,
} from '../src/client/format'

describe('format（P4 Task 4：从 charts.tsx 迁出）', () => {
  it('formatTokens：K/M 两级', () => {
    expect(formatTokens(1_280_000)).toBe('1.28M')
    expect(formatTokens(950)).toBe('950')
    expect(formatTokens(0)).toBe('0')
    expect(formatTokens(1500)).toBe('1.5K')
  })
  it('formatTokensCn：万/亿两级 + 边界', () => {
    expect(formatTokensCn(150_000_000)).toBe('1.5亿')
    expect(formatTokensCn(345_000)).toBe('34.5万')
    expect(formatTokensCn(8_500)).toBe('8500')
    expect(formatTokensCn(0)).toBe('0')
    expect(formatTokensCn(99_999_999.99)).toBe('10000万')
    expect(formatTokensCn(1e8)).toBe('1亿')
  })
  it('formatYuan 固定两位', () => {
    expect(formatYuan(1.623)).toBe('¥1.62')
    expect(formatYuan(0)).toBe('¥0.00')
    expect(formatYuan(12)).toBe('¥12.00')
  })
  it('formatCompactYuan 阈值', () => {
    expect(formatCompactYuan(3.25)).toBe('¥3.25')
    expect(formatCompactYuan(0)).toBe('¥0.00')
    expect(formatCompactYuan(9999.99)).toBe('¥9999.99')
    expect(formatCompactYuan(10000)).toBe('¥1万')
    expect(formatCompactYuan(12345.67)).toBe('¥1.2万')
    expect(formatCompactYuan(123456789)).toBe('¥1.2亿')
  })
  it('fmtTokens 跟随单位模式', () => {
    expect(fmtTokens(1_500_000, 'km')).toBe('1.5M')
    expect(fmtTokens(1_500_000, 'cn')).toBe('150万')
  })
})
