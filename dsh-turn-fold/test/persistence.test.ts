import { describe, expect, it } from 'vitest'
import { createExpandedStore, type StorageLike } from '../src/client/persistence.js'

function fakeStorage(): StorageLike & { data: Map<string, string> } {
  const data = new Map<string, string>()
  return {
    data,
    getItem: (k) => data.get(k) ?? null,
    setItem: (k, v) => {
      data.set(k, v)
    },
  }
}

describe('createExpandedStore', () => {
  it('remember 展开 → load 命中；收起 → 移除', () => {
    const store = createExpandedStore(fakeStorage(), 'dsh-turn-fold:expanded')
    store.remember('s1', 2, true)
    store.remember('s1', 5, true)
    expect(store.load('s1')).toEqual(new Set([2, 5]))
    store.remember('s1', 2, false)
    expect(store.load('s1')).toEqual(new Set([5]))
  })

  it('按 sessionId 隔离', () => {
    const store = createExpandedStore(fakeStorage(), 'dsh-turn-fold:expanded')
    store.remember('s1', 1, true)
    expect(store.load('s2')).toEqual(new Set())
  })

  it('key 格式为 prefix:sessionId', () => {
    const storage = fakeStorage()
    const store = createExpandedStore(storage, 'dsh-turn-fold:expanded')
    store.remember('s1', 1, true)
    expect(storage.data.has('dsh-turn-fold:expanded:s1')).toBe(true)
  })

  it('损坏的 JSON / 非数组 → 空 Set；非法元素被过滤', () => {
    const storage = fakeStorage()
    const store = createExpandedStore(storage, 'p')
    storage.setItem('p:s1', '{oops')
    expect(store.load('s1')).toEqual(new Set())
    storage.setItem('p:s1', JSON.stringify([1, 'x', -2, 3.5, 4]))
    expect(store.load('s1')).toEqual(new Set([1, 4]))
  })

  it('sessionId undefined → 不读不写', () => {
    const storage = fakeStorage()
    const store = createExpandedStore(storage, 'p')
    expect(store.load(undefined)).toEqual(new Set())
    store.remember(undefined, 1, true)
    expect(storage.data.size).toBe(0)
  })

  it('storage.setItem 抛错 → remember 不抛，后续读写不受影响', () => {
    const storage = fakeStorage()
    storage.setItem = () => {
      throw new Error('QuotaExceededError')
    }
    const store = createExpandedStore(storage, 'p')
    expect(() => store.remember('s1', 1, true)).not.toThrow()
    expect(store.load('s1')).toEqual(new Set())
  })
})
