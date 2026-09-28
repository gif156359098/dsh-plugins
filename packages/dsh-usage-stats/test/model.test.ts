import { describe, expect, it } from 'vitest'
import {
  headerFingerprint,
  numOrZero,
  rowTokens,
  usageTotalTokens,
  type UsageRow,
} from '../src/model'

describe('numOrZero', () => {
  it('非数字一律计 0（Review Focus #3）', () => {
    expect(numOrZero(undefined)).toBe(0)
    expect(numOrZero(null)).toBe(0)
    expect(numOrZero('123')).toBe(0)
    expect(numOrZero(Number.NaN)).toBe(0)
    expect(numOrZero(-5)).toBe(0)
    expect(numOrZero(Number.POSITIVE_INFINITY)).toBe(0)
  })
  it('合法非负有限数原样返回', () => {
    expect(numOrZero(0)).toBe(0)
    expect(numOrZero(42)).toBe(42)
  })
})

describe('rowTokens 与 usageTotalTokens 口径不同（spec §6 规则 5/6）', () => {
  const row: UsageRow = {
    time: 1,
    provider: 'p',
    model: 'm',
    input: 450,
    cacheRead: 226560,
    cacheWrite: 7,
    output: 427,
    reasoning: 0,
  }
  it('rowTokens 含 cacheWrite', () => {
    expect(rowTokens(row)).toBe(450 + 226560 + 7 + 427)
  })
  it('usageTotalTokens 不含 cacheWrite', () => {
    expect(usageTotalTokens({ inputTokens: 450, cacheReadTokens: 226560, outputTokens: 427 })).toBe(
      450 + 226560 + 427,
    )
  })
})

describe('headerFingerprint', () => {
  it('同 incarnation 稳定', () => {
    const h = { id: 'a', createdAt: 1, cwd: '/x', delegationDepth: 0 }
    expect(headerFingerprint(h)).toBe(headerFingerprint({ ...h }))
  })
  it('id 复用（createdAt 不同）产生不同指纹', () => {
    const a = headerFingerprint({ id: 'a', createdAt: 1, delegationDepth: 0 })
    const b = headerFingerprint({ id: 'a', createdAt: 2, delegationDepth: 0 })
    expect(a).not.toBe(b)
  })
  it('缺失字段不产生 undefined 字面量', () => {
    expect(headerFingerprint({ id: 'a', createdAt: 1, delegationDepth: 0 })).not.toContain(
      'undefined',
    )
  })
})
