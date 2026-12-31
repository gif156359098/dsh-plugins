/**
 * 旧宿主 schemastery < 3.18.3 没有 `.volatile()`；markVolatile 必须降级为原样返回、永不抛，
 * 读字段的 helper 必须同时兼容 Volatile<T>（`.get()`）与降级后的裸值。
 */
import { describe, expect, it } from 'vitest'
import {
  markVolatile,
  readBooleanField,
  readNumberField,
  readStringArrayField,
  readStringField,
} from '../src/volatile-field.js'

describe('markVolatile', () => {
  it('宿主有 .volatile() → 调用一次并返回标记后的自身', () => {
    const calls: string[] = []
    const schema = {
      volatile() {
        calls.push('volatile')
        return this
      },
    }
    expect(markVolatile(schema)).toBe(schema)
    expect(calls).toEqual(['volatile'])
  })

  it('宿主没有 .volatile() → 原样返回、不抛', () => {
    const schema = { default: () => true }
    expect(() => markVolatile(schema)).not.toThrow()
    expect(markVolatile(schema)).toBe(schema)
  })

  it('同名成员存在但不是函数 → 同样降级而不是炸', () => {
    const schema = { volatile: true }
    expect(markVolatile(schema)).toBe(schema)
  })
})

describe('字段安全读取', () => {
  it('字符串字段兼容 Volatile 包装、裸值与非法值', () => {
    expect(readStringField({ get: () => 'C:\\niu.exe' }, '')).toBe('C:\\niu.exe')
    expect(readStringField('C:\\niu.exe', '')).toBe('C:\\niu.exe')
    expect(readStringField({ get: () => undefined }, 'fallback')).toBe('fallback')
    expect(readStringField({ get: () => 42 }, 'fallback')).toBe('fallback')
    expect(readStringField(undefined, 'fallback')).toBe('fallback')
  })

  it('布尔字段兼容 Volatile 包装、裸值与非法值', () => {
    expect(readBooleanField({ get: () => false }, true)).toBe(false)
    expect(readBooleanField(false, true)).toBe(false)
    expect(readBooleanField({ get: () => undefined }, true)).toBe(true)
    expect(readBooleanField('false', true)).toBe(true)
    expect(readBooleanField(undefined, false)).toBe(false)
  })

  it('数值字段兼容 Volatile 包装、裸值与非法值', () => {
    expect(readNumberField({ get: () => 30 }, 120)).toBe(30)
    expect(readNumberField(30, 120)).toBe(30)
    expect(readNumberField({ get: () => Number.NaN }, 120)).toBe(120)
    expect(readNumberField(Number.POSITIVE_INFINITY, 120)).toBe(120)
    expect(readNumberField('30', 120)).toBe(120)
    expect(readNumberField(undefined, 120)).toBe(120)
  })

  it('字符串数组字段兼容 Volatile 包装、裸值并过滤非字符串项', () => {
    expect(readStringArrayField({ get: () => ['C:\\a', 'C:\\b'] }, [])).toEqual(['C:\\a', 'C:\\b'])
    expect(readStringArrayField(['C:\\a', 1, 'C:\\b'], [])).toEqual(['C:\\a', 'C:\\b'])
    expect(readStringArrayField({ get: () => 'nope' }, ['fallback'])).toEqual(['fallback'])
    expect(readStringArrayField(undefined, ['fallback'])).toEqual(['fallback'])
  })
})
