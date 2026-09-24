/**
 * 钉子：宿主 schemastery 太旧（< 3.18.3，没有 `.volatile()` 方法）时，`Config` 必须照样能求值。
 *
 * 现场（2026-09-23 升级 0.1.7-alpha.2）：profile 顶层 `@deepseek-ai/schemastery` 落到
 * 3.18.2，两个用裸 `.volatile()` 的插件在**模块顶层**抛
 * `TypeError: z.natural(...).min(...).max(...).default(...).volatile is not a function`
 * ⇒ 插件 failed to import、整条消失（启动日志只有 "failed to import"）。
 *
 * 这里用「没有 volatile 方法的假 schema」复现旧宿主：markVolatile 必须降级而不抛；
 * readNumberField 必须同时读得懂 `Volatile`（`.get()`）与降级后的裸数字。
 */
import { describe, expect, it } from 'vitest'
import { markVolatile, readNumberField } from '../src/volatile-field.js'

describe('markVolatile', () => {
  it('宿主有 .volatile() → 调用一次，返回标记后的自身', () => {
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

  it('宿主没有 .volatile()（schemastery 3.18.1/3.18.2）→ 原样返回、不抛', () => {
    const schema = { default: () => 256 }
    expect(() => markVolatile(schema)).not.toThrow()
    expect(markVolatile(schema)).toBe(schema)
  })

  it('同名成员存在但不是函数（旧宿主的布尔元数据）→ 同样降级而不是炸', () => {
    const schema = { volatile: true }
    expect(markVolatile(schema)).toBe(schema)
  })
})

describe('readNumberField', () => {
  it('Volatile 字段 → 取 .get()', () => {
    expect(readNumberField({ get: () => 128 }, 256)).toBe(128)
  })

  it('降级后的裸数字 → 直接用（不是 Volatile 也能读）', () => {
    expect(readNumberField(64, 256)).toBe(64)
  })

  it('undefined / NaN / 空 Volatile → 兜底默认值', () => {
    expect(readNumberField(undefined, 256)).toBe(256)
    expect(readNumberField(Number.NaN, 256)).toBe(256)
    expect(readNumberField({ get: () => undefined }, 256)).toBe(256)
  })
})
