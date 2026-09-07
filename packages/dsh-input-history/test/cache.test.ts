import { describe, expect, it } from 'vitest'
import { InputHistoryCache } from '../src/client/cache.js'

describe('InputHistoryCache', () => {
  it('ensureLoaded 拉取并派生 texts（trim/连续去重）', async () => {
    const c = new InputHistoryCache()
    c.reset('s1')
    await c.ensureLoaded(async () => ({
      entries: [
        { seq: 1, time: 1, turn: 0, text: 'a' },
        { seq: 2, time: 2, turn: 0, text: '' },
        { seq: 3, time: 3, turn: 0, text: 'b' },
        { seq: 4, time: 4, turn: 0, text: 'b' },
      ],
      total: 4,
      hasMore: false,
    }))
    expect(c.texts()).toEqual(['a', 'b'])
    expect(c.snapshot().total).toBe(4)
    expect(c.snapshot().error).toBe(false)
  })

  it('applyTail 增量：seq 单调 + 连续重复去重 + lastSeq 推进', async () => {
    const c = new InputHistoryCache()
    c.reset('s1')
    await c.ensureLoaded(async () => ({
      entries: [{ seq: 5, time: 5, turn: 0, text: 'z' }],
      total: 1,
      hasMore: false,
    }))
    c.applyTail([
      { seq: 4, time: 0, turn: 0, text: 'old' }, // 旧 seq 跳过
      { seq: 6, time: 6, turn: 0, text: 'n1' },
      { seq: 7, time: 7, turn: 0, text: 'n1' }, // 连续重复跳过
      { seq: 8, time: 8, turn: 0, text: 'n2' },
    ])
    expect(c.texts()).toEqual(['z', 'n1', 'n2'])
  })

  it('reset 清空 + generation 守卫（旧拉取结果丢弃）', async () => {
    const c = new InputHistoryCache()
    c.reset('s1')
    let resolve1!: (v: {
      entries: { seq: number; time: number; turn: number; text: string }[]
      total: number
      hasMore: boolean
    }) => void
    const p1 = c.ensureLoaded(
      () =>
        new Promise<{
          entries: { seq: number; time: number; turn: number; text: string }[]
          total: number
          hasMore: boolean
        }>((resolve) => {
          resolve1 = resolve
        }),
    )
    c.reset('s2') // 会话切换
    resolve1({ entries: [], total: 0, hasMore: false })
    await p1
    expect(c.snapshot().sessionId).toBe('s2')
    expect(c.snapshot().loading).toBe(false)
    expect(c.texts()).toEqual([])
  })

  it('加载失败 → error=true；降级数据面由此兜底', async () => {
    const c = new InputHistoryCache()
    c.reset('s1')
    await c.ensureLoaded(async () => {
      throw new Error('network')
    })
    expect(c.snapshot().error).toBe(true)
    expect(c.snapshot().loading).toBe(false)
  })

  it('无会话（undefined）直接返回；加载中 in-flight 合并', async () => {
    const c = new InputHistoryCache()
    c.reset(undefined)
    await c.ensureLoaded(async () => ({ entries: [], total: 0, hasMore: false })) // 直接 resolve
    let calls = 0
    c.reset('s1')
    const loader = async () => {
      calls += 1
      return { entries: [{ seq: 1, time: 1, turn: 0, text: 'x' }], total: 1, hasMore: false }
    }
    const [a, b] = [c.ensureLoaded(loader), c.ensureLoaded(loader)]
    await Promise.all([a, b])
    expect(calls).toBe(1)
    expect(c.texts()).toEqual(['x'])
  })

  it('加载完成后再次 ensureLoaded 不重复请求', async () => {
    const c = new InputHistoryCache()
    c.reset('s1')
    let calls = 0
    const loader = async () => {
      calls += 1
      return { entries: [{ seq: 1, time: 1, turn: 0, text: 'x' }], total: 1, hasMore: false }
    }
    await c.ensureLoaded(loader)
    await c.ensureLoaded(loader)
    expect(calls).toBe(1)
  })
})
