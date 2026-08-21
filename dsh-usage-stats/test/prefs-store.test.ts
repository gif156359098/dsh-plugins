import { describe, expect, it, vi } from 'vitest'
import { createPrefsStore } from '../src/client/prefs-store'
import type { UsageStatsConfigLike } from '../src/client/card-model'

describe('prefs-store', () => {
  it('loads persisted ui prefs from config and applies them', async () => {
    const get = vi.fn(
      async () => ({ ui: { metric: 'tokens', unit: 'cn', chart: 'line' } }) as UsageStatsConfigLike,
    )
    const set = vi.fn(async () => true)
    const store = createPrefsStore({ get, set })
    await vi.waitFor(() => expect(store.getSnapshot().ready).toBe(true))
    const s = store.getSnapshot()
    expect(s.metric).toBe('tokens')
    expect(s.unit).toBe('cn')
    expect(s.chart).toBe('line')
  })
  it('keeps defaults when config has no ui section', async () => {
    const store = createPrefsStore({
      get: async () => ({ enabled: true }) as UsageStatsConfigLike,
      set: async () => true,
    })
    await vi.waitFor(() => expect(store.getSnapshot().ready).toBe(true))
    expect(store.getSnapshot().metric).toBe('cost')
    expect(store.getSnapshot().unit).toBe('km')
    expect(store.getSnapshot().chart).toBe('bar')
  })
  it('applies per-field defaults for a partial ui section', async () => {
    const store = createPrefsStore({
      get: async () => ({ ui: { chart: 'line' } }) as UsageStatsConfigLike,
      set: async () => true,
    })
    await vi.waitFor(() => expect(store.getSnapshot().ready).toBe(true))
    expect(store.getSnapshot().chart).toBe('line')
    expect(store.getSnapshot().metric).toBe('cost')
    expect(store.getSnapshot().unit).toBe('km')
  })
  it('flags loadFailed with defaults on load failure and retry recovers', async () => {
    let fail = true
    const store = createPrefsStore({
      get: async () => (fail ? null : ({ ui: { chart: 'line' } } as UsageStatsConfigLike)),
      set: async () => true,
    })
    await vi.waitFor(() => expect(store.getSnapshot().loadFailed).toBe(true))
    expect(store.getSnapshot().ready).toBe(false)
    expect(store.getSnapshot().chart).toBe('bar')
    fail = false
    store.retry()
    await vi.waitFor(() => expect(store.getSnapshot().ready).toBe(true))
    expect(store.getSnapshot().chart).toBe('line')
  })
  it('optimistically updates on set and persists via deps.set', async () => {
    const set = vi.fn(async () => true)
    const store = createPrefsStore({ get: async () => null, set })
    await vi.waitFor(() => expect(store.getSnapshot().loadFailed).toBe(true))
    store.setUnit('cn')
    expect(store.getSnapshot().unit).toBe('cn') // 乐观更新，立即可见
    await vi.waitFor(() =>
      expect(set).toHaveBeenCalledWith({ metric: 'cost', unit: 'cn', chart: 'bar' }),
    )
  })
  it('coalesces in-flight saves to the latest prefs (no stale overwrite)', async () => {
    let resolveSet: ((ok: boolean) => void) | null = null
    const set = vi.fn(
      () =>
        new Promise<boolean>((res) => {
          resolveSet = res
        }),
    )
    const store = createPrefsStore({ get: async () => null, set })
    await vi.waitFor(() => expect(store.getSnapshot().loadFailed).toBe(true))
    store.setChart('line') // 第一次点击：PUT 在途
    store.setChart('bar') // 在途期间的点击：合并
    store.setUnit('cn') // 再点：继续合并
    resolveSet!(true)
    await vi.waitFor(() => expect(set).toHaveBeenCalledTimes(2))
    expect(set).toHaveBeenLastCalledWith({ metric: 'cost', unit: 'cn', chart: 'bar' })
  })
  it('flags saveFailed on failure, keeps local value, save() retries and clears', async () => {
    let ok = false
    const set = vi.fn(async () => ok)
    const store = createPrefsStore({ get: async () => null, set })
    await vi.waitFor(() => expect(store.getSnapshot().loadFailed).toBe(true))
    store.setMetric('tokens')
    await vi.waitFor(() => expect(store.getSnapshot().saveFailed).toBe(true))
    expect(store.getSnapshot().metric).toBe('tokens') // 本地值保留
    ok = true
    store.save()
    await vi.waitFor(() => expect(store.getSnapshot().saveFailed).toBe(false))
    expect(store.getSnapshot().metric).toBe('tokens')
  })
  it('keeps a stable snapshot identity between changes', () => {
    const store = createPrefsStore({ get: async () => null, set: async () => true })
    const a = store.getSnapshot()
    const b = store.getSnapshot()
    expect(a).toBe(b) // useSyncExternalStore 契约：未变时同一引用
  })
})
