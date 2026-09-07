import { describe, expect, it } from 'vitest'
import {
  DEFAULT_MAX_ENTRIES,
  createSettingsModel,
  parseMaxEntries,
} from '../src/client/settings-model.js'

describe('parseMaxEntries', () => {
  it('空/非整数/越界 → null；合法 → 数值', () => {
    expect(parseMaxEntries('')).toBeNull()
    expect(parseMaxEntries('  ')).toBeNull()
    expect(parseMaxEntries('abc')).toBeNull()
    expect(parseMaxEntries('1.5')).toBeNull()
    expect(parseMaxEntries('15')).toBeNull()
    expect(parseMaxEntries('1025')).toBeNull()
    expect(parseMaxEntries('64')).toBe(64)
    expect(parseMaxEntries(' 256 ')).toBe(256)
  })
})

describe('createSettingsModel', () => {
  const mkScope = (value: unknown, writable = true) => {
    const listeners = new Set<() => void>()
    return {
      snap: { status: 'ready' as string, value, writable },
      getSnapshot: () => ({ status: 'ready', value, writable: writable && true }),
      subscribe: (fn: () => void) => {
        listeners.add(fn)
        return () => listeners.delete(fn)
      },
      set: async () => undefined,
      emit: () => {
        for (const fn of listeners) fn()
      },
    }
  }

  it('首次 ready → seed 值；缺省 → 默认 256', () => {
    const scope = mkScope({ maxEntries: 64 })
    const m = createSettingsModel(scope)
    expect(m.getSnapshot().maxEntriesText).toBe('64')
    const defScope = mkScope({})
    const m2 = createSettingsModel(defScope)
    expect(m2.getSnapshot().maxEntriesText).toBe(String(DEFAULT_MAX_ENTRIES))
  })

  it('staged 编辑 dirty/invalid；save 成功后 baseline 更新', async () => {
    const scope = mkScope({ maxEntries: 64 })
    const m = createSettingsModel(scope)
    m.setMaxEntriesText('128')
    expect(m.getSnapshot().dirty).toBe(true)
    expect(m.getSnapshot().invalid).toBe(false)
    await m.save()
    expect(m.getSnapshot().dirty).toBe(false)
  })

  it('invalid 输入不可 save（save 无副作用）', async () => {
    let setCalls = 0
    const scope = mkScope({ maxEntries: 64 })
    const m = createSettingsModel({
      ...scope,
      set: async () => {
        setCalls += 1
      },
    })
    m.setMaxEntriesText('9999')
    expect(m.getSnapshot().invalid).toBe(true)
    await m.save()
    expect(setCalls).toBe(0)
    expect(m.getSnapshot().dirty).toBe(false)
  })

  it('set 拒绝 → error 状态并保留 staged', async () => {
    const scope = mkScope({ maxEntries: 64 })
    const m = createSettingsModel({
      ...scope,
      set: async () => {
        throw new Error('rejected')
      },
    })
    m.setMaxEntriesText('128')
    await m.save()
    expect(m.getSnapshot().status).toBe('error')
    expect(m.getSnapshot().maxEntriesText).toBe('128')
  })

  it('discard 回到 baseline；reset 回默认', () => {
    const scope = mkScope({ maxEntries: 64 })
    const m = createSettingsModel(scope)
    m.setMaxEntriesText('128')
    m.discard()
    expect(m.getSnapshot().maxEntriesText).toBe('64')
    m.setMaxEntriesText('128')
    m.reset()
    expect(m.getSnapshot().maxEntriesText).toBe(String(DEFAULT_MAX_ENTRIES))
  })
  it('getSnapshot 引用稳定（useSyncExternalStore 硬约束）', () => {
    const scope = mkScope({ maxEntries: 64 })
    const m = createSettingsModel(scope)
    const a = m.getSnapshot()
    const b = m.getSnapshot()
    expect(a).toBe(b)
    m.setMaxEntriesText('128')
    const c = m.getSnapshot()
    expect(c).not.toBe(a)
    expect(c.maxEntriesText).toBe('128')
    const d = m.getSnapshot()
    expect(d).toBe(c)
    m.discard()
    expect(m.getSnapshot().maxEntriesText).toBe('64')
  })
})
