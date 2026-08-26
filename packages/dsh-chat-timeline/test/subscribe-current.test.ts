import { describe, expect, it, vi } from 'vitest'
import { subscribeOnCurrentChange } from '../src/client/index.js'

/** 最小订阅容器：返回发布函数与退订函数。 */
function fakeList(initial: string | undefined) {
  let current = initial
  const listeners = new Set<() => void>()
  return {
    getCurrent: () => current,
    setCurrent: (v: string | undefined) => {
      current = v
    },
    publish: () => {
      for (const l of listeners) l()
    },
    subscribe: (l: () => void) => {
      listeners.add(l)
      return () => listeners.delete(l)
    },
  }
}

describe('subscribeOnCurrentChange', () => {
  it('current 未变（其它会话活动更新列表）时不触发', () => {
    const list = fakeList('s1')
    const listener = vi.fn()
    const off = subscribeOnCurrentChange(list.getCurrent, list.subscribe, listener)
    // 其它会话流式输出：列表快照发布，但 current 仍是 s1 → 不触发
    list.publish()
    list.publish()
    expect(listener).not.toHaveBeenCalled()
    off()
  })

  it('current 变化时触发一次', () => {
    const list = fakeList('s1')
    const listener = vi.fn()
    const off = subscribeOnCurrentChange(list.getCurrent, list.subscribe, listener)
    list.setCurrent('s2')
    list.publish()
    expect(listener).toHaveBeenCalledTimes(1)
    // 再发布（current 未再变）→ 不重复触发
    list.publish()
    expect(listener).toHaveBeenCalledTimes(1)
    off()
  })

  it('undefined → 具体会话（初始进入会话）也触发', () => {
    const list = fakeList(undefined)
    const listener = vi.fn()
    const off = subscribeOnCurrentChange(list.getCurrent, list.subscribe, listener)
    list.setCurrent('s1')
    list.publish()
    expect(listener).toHaveBeenCalledTimes(1)
    off()
  })

  it('退订后不再触发', () => {
    const list = fakeList('s1')
    const listener = vi.fn()
    const off = subscribeOnCurrentChange(list.getCurrent, list.subscribe, listener)
    off()
    list.setCurrent('s2')
    list.publish()
    expect(listener).not.toHaveBeenCalled()
  })
})
