import { describe, expect, it } from 'vitest'
import { Config, NS } from '../src/index.js'

// NOTE: schemastery 3.18.1 schemas are callable (Config(input) -> validated
// output; throws ValidationError on invalid input) — there is no zod-style
// `.parse()` method, so the brief's `Config.parse(...)` calls are written as
// `Config(...)` with identical assertions.

describe('TurnFoldConfig schema', () => {
  it('namespace 为 turn-fold', () => {
    expect(NS).toBe('turn-fold')
  })

  it('空输入 → 默认 enabled=true, autoFold=true', () => {
    const parsed = Config({})
    expect(parsed.enabled).toBe(true)
    expect(parsed.autoFold).toBe(true)
  })

  it('显式 false 生效', () => {
    const parsed = Config({ enabled: false, autoFold: false })
    expect(parsed.enabled).toBe(false)
    expect(parsed.autoFold).toBe(false)
  })

  it('非法 autoFold 类型被拒绝', () => {
    // 运行期输入未经 TS 校验（如外部配置源），故经 any 传入。
    // eslint-disable-next-line @typescript-eslint/no-explicit-any -- 用例刻意模拟未经校验的外部配置源；unknown 无法通过 schemastery 可调用签名的编译检查
    const badInput: any = { autoFold: 'yes' }
    expect(() => Config(badInput)).toThrow()
  })
})
