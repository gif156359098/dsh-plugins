import { describe, expect, it } from 'vitest'
import { Config, NS } from '../src/index.js'

// NOTE: schemastery 3.18.x schemas are callable (Config(input) -> validated output;
// throws ValidationError on invalid input) — there is no zod-style `.parse()` method.

describe('TurnFoldConfig schema', () => {
  it('namespace 为 turn-fold', () => {
    expect(NS).toBe('turn-fold')
  })

  it('空输入 → schema 默认值', () => {
    const parsed = Config({})
    expect(parsed.enabled).toBe(true)
    expect(parsed.autoLoadOlder).toBe(true)
    expect(parsed.loadTriggerScreens).toBe(2)
    expect(parsed.recycle).toBe(true)
    expect(parsed.recycleDelaySeconds).toBe(90)
  })

  it('显式值生效', () => {
    const parsed = Config({
      enabled: false,
      autoLoadOlder: false,
      loadTriggerScreens: 5,
      recycle: false,
      recycleDelaySeconds: 30,
    })
    expect(parsed.enabled).toBe(false)
    expect(parsed.autoLoadOlder).toBe(false)
    expect(parsed.loadTriggerScreens).toBe(5)
    expect(parsed.recycle).toBe(false)
    expect(parsed.recycleDelaySeconds).toBe(30)
  })

  it('非法类型被拒绝', () => {
    // 运行期输入未经 TS 校验（如外部配置源），故经 any 传入。
    // eslint-disable-next-line @typescript-eslint/no-explicit-any -- 用例刻意模拟未经校验的外部配置源
    const badInput: any = { autoLoadOlder: 'yes' }
    expect(() => Config(badInput)).toThrow()
  })

  it('超出上界的屏数被拒绝', () => {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any -- 同上
    const badInput: any = { loadTriggerScreens: 999 }
    expect(() => Config(badInput)).toThrow()
  })
})
