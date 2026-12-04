// @vitest-environment node
/**
 * `readBooleanField` 的契约：带 volatile 标记时是 `Volatile<T>`（要 `.get()`），
 * 宿主 schemastery 太旧时降级成裸布尔；两种形态都要读得懂，其余一律兜底。
 */
import { describe, expect, it } from 'vitest'
import { readBooleanField } from '../src/volatile-field.js'

describe('readBooleanField', () => {
  it('Volatile 字段 → 取 .get()', () => {
    expect(readBooleanField({ get: () => true }, false)).toBe(true)
    expect(readBooleanField({ get: () => false }, true)).toBe(false)
  })

  it('降级后的裸布尔 → 直接用（不是 Volatile 也能读）', () => {
    expect(readBooleanField(true, false)).toBe(true)
    expect(readBooleanField(false, true)).toBe(false)
  })

  it('undefined / 非布尔 / 空 Volatile → 兜底默认值', () => {
    expect(readBooleanField(undefined, false)).toBe(false)
    expect(readBooleanField(undefined, true)).toBe(true)
    expect(readBooleanField('yes', false)).toBe(false)
    expect(readBooleanField({ get: () => undefined }, true)).toBe(true)
  })
})
