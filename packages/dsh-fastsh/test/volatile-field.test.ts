/**
 * 钉子：宿主 schemastery 太旧（< 3.18.3，没有 `.volatile()` 方法）时，`Config` 必须照样能求值。
 *
 * 现场（2026-09-23 升级 0.1.7-alpha.2）：profile 顶层 `@deepseek-ai/schemastery` 落到
 * 3.18.2，本插件与 dsh-input-history 在**模块顶层**抛
 * `TypeError: z.boolean(...).default(...).volatile is not a function` ⇒ failed to import、
 * 整条插件消失（启动日志只有 "failed to import"）。
 *
 * markVolatile 的契约：有方法就标记，没有（或不是函数）就原样返回——永不抛。
 */
import { describe, expect, it } from 'vitest'
import { markVolatile } from '../src/volatile-field.js'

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
    const schema = { default: () => true }
    expect(() => markVolatile(schema)).not.toThrow()
    expect(markVolatile(schema)).toBe(schema)
  })

  it('同名成员存在但不是函数（旧宿主的布尔元数据）→ 同样降级而不是炸', () => {
    const schema = { volatile: true }
    expect(markVolatile(schema)).toBe(schema)
  })
})
