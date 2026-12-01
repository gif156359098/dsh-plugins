import { beforeEach, describe, expect, it } from 'vitest'
import {
  readUsage,
  recordUsage,
  selectionKey,
  shortlist,
  USAGE_STORAGE_KEY,
  writeUsage,
  type UsageTable,
} from '../src/client/usage.js'

/** 最小 Storage 替身：只实现被测代码用到的 get/set/remove。 */
class MemoryStorage {
  readonly map = new Map<string, string>()
  getItem(key: string): string | null {
    return this.map.get(key) ?? null
  }
  setItem(key: string, value: string): void {
    this.map.set(key, value)
  }
  removeItem(key: string): void {
    this.map.delete(key)
  }
}

beforeEach(() => {
  ;(globalThis as { localStorage?: unknown }).localStorage = new MemoryStorage()
})

function tableOf(entries: Record<string, { count: number; lastUsedAt: number }>): UsageTable {
  return entries
}

describe('readUsage', () => {
  it('空存储返回空表', () => {
    expect(readUsage()).toEqual({})
  })

  it('损坏 JSON 静默重置', () => {
    globalThis.localStorage.setItem(USAGE_STORAGE_KEY, '{not json')
    expect(readUsage()).toEqual({})
  })

  it('丢弃形状不对的条目，保留合法条目', () => {
    globalThis.localStorage.setItem(
      USAGE_STORAGE_KEY,
      JSON.stringify({
        'a/b': { count: 2, lastUsedAt: 10 },
        'c/d': { count: 0, lastUsedAt: 10 },
        'e/f': { count: 'x', lastUsedAt: 10 },
        'g/h': { count: 1 },
        'i/j': null,
      }),
    )
    expect(readUsage()).toEqual({ 'a/b': { count: 2, lastUsedAt: 10 } })
  })
})

describe('recordUsage', () => {
  it('首次记 1 次并写回', () => {
    recordUsage('p/m', 1000)
    expect(readUsage()).toEqual({ 'p/m': { count: 1, lastUsedAt: 1000 } })
  })

  it('重复切换累加次数并刷新时间', () => {
    recordUsage('p/m', 1000)
    recordUsage('p/m', 2000)
    expect(readUsage()).toEqual({ 'p/m': { count: 2, lastUsedAt: 2000 } })
  })

  it('超过 500 条时丢弃最久未使用的条目', () => {
    const seeded: UsageTable = {}
    for (let index = 0; index < 505; index += 1) {
      seeded[`p/m${index}`] = { count: 1, lastUsedAt: index }
    }
    writeUsage(seeded)
    recordUsage('p/new', 10_000)
    const table = readUsage()
    expect(Object.keys(table)).toHaveLength(500)
    expect(table['p/new']).toEqual({ count: 1, lastUsedAt: 10_000 })
    // 时间戳最小的 6 条被淘汰（505 + 1 - 500）
    expect(table['p/m0']).toBeUndefined()
    expect(table['p/m5']).toBeUndefined()
    expect(table['p/m6']).toBeDefined()
  })
})

describe('shortlist', () => {
  it('空表返回空名单', () => {
    expect(shortlist({})).toEqual([])
  })

  it('常用整段在前（按次数），最近整段在后（按时间），不交替', () => {
    const table = tableOf({
      'a/1': { count: 9, lastUsedAt: 100 },
      'b/2': { count: 7, lastUsedAt: 900 },
      'c/3': { count: 5, lastUsedAt: 800 },
      'd/4': { count: 1, lastUsedAt: 700 },
      'e/5': { count: 1, lastUsedAt: 600 },
    })
    // 常用段 a b c（次数降序）整段在顶；最近段只剩 d e（时间降序）
    expect(shortlist(table)).toEqual([
      { key: 'a/1', kind: 'pinned' },
      { key: 'b/2', kind: 'pinned' },
      { key: 'c/3', kind: 'pinned' },
      { key: 'd/4', kind: 'recent' },
      { key: 'e/5', kind: 'recent' },
    ])
  })

  it('只用过一次的模型不进常用段，按最近时间补在后面', () => {
    const table = tableOf({
      'a/1': { count: 4, lastUsedAt: 100 },
      'b/2': { count: 1, lastUsedAt: 900 },
      'c/3': { count: 1, lastUsedAt: 800 },
    })
    expect(shortlist(table)).toEqual([
      { key: 'a/1', kind: 'pinned' },
      { key: 'b/2', kind: 'recent' },
      { key: 'c/3', kind: 'recent' },
    ])
  })

  it('同一模型双重身份只取一次且优先标成常用', () => {
    const entries = shortlist(
      tableOf({
        'a/1': { count: 5, lastUsedAt: 999 },
        'b/2': { count: 1, lastUsedAt: 10 },
      }),
    )
    expect(entries.filter((entry) => entry.key === 'a/1')).toEqual([{ key: 'a/1', kind: 'pinned' }])
  })

  it('最多 5 条', () => {
    const table: UsageTable = {}
    for (let index = 0; index < 12; index += 1) {
      table[`p/m${index}`] = { count: index + 1, lastUsedAt: index }
    }
    expect(shortlist(table)).toHaveLength(5)
  })
})

describe('selectionKey', () => {
  it('拼成 provider/model', () => {
    expect(selectionKey({ provider: 'deepseek-account', model: 'deepseek-v4' })).toBe(
      'deepseek-account/deepseek-v4',
    )
  })
})
