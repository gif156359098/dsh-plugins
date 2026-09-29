import { afterEach, describe, expect, it, vi } from 'vitest'
import { createSummaryStore } from '../src/client/summary-store'
import type { UsageApiResult, UsageSummary } from '../src/client/usage-api'

// P2 起客户端直接用宿主 query.ts 的 QueryResult
const emptyBucket = () => ({
  requests: 0,
  input: 0,
  cacheRead: 0,
  cacheWrite: 0,
  output: 0,
  reasoning: 0,
  tokens: 0,
  cost: 0,
  costPeak: 0,
  tokenPeak: 0,
  costOff: 0,
  tokenOff: 0,
})

const empty: UsageSummary = {
  totals: { ...emptyBucket(), sessions: 0 },
  byProject: [],
  byDepth: { main: emptyBucket(), subagent: emptyBucket() },
  byModel: [],
  daily: [],
  hourly: Array.from({ length: 24 }, (_, hour) => ({
    hour,
    tokens: 0,
    cost: 0,
    tokenPeak: 0,
    tokenOff: 0,
    costPeak: 0,
    costOff: 0,
    input: 0,
    cacheRead: 0,
    output: 0,
    reasoning: 0,
  })),
  sessions: [],
  meta: { enabled: true, unPricedModels: [], failedSessions: 0, degraded: false, since: null },
}

const sample: UsageSummary = {
  ...empty,
  totals: {
    ...emptyBucket(),
    sessions: 1,
    requests: 1,
    input: 200,
    cacheRead: 100,
    output: 300,
    tokens: 600,
    costPeak: 3,
    costOff: 1.5,
    cost: 4.5,
  },
}

function make() {
  const resolvers: Array<(r: UsageApiResult) => void> = []
  const summary = vi.fn(
    () =>
      new Promise<UsageApiResult>((res) => {
        resolvers.push(res)
      }),
  )
  const store = createSummaryStore({ summary })
  return { store, summary, resolvers }
}

afterEach(() => {
  vi.useRealTimers()
})

describe('summary store', () => {
  it('first load: loading then ready with data and updatedAt', async () => {
    const { store, resolvers } = make()
    store.refresh()
    expect(store.getSnapshot().loading).toBe(true)
    resolvers[0]!({ ok: true, value: empty })
    await vi.waitFor(() => {
      expect(store.getSnapshot().data).not.toBeNull()
    })
    const s = store.getSnapshot()
    expect(s.loading).toBe(false)
    expect(s.refreshing).toBe(false)
    expect(s.error).toBeNull()
    expect(s.updatedAt).not.toBeNull()
  })

  it('refresh keeps the previous data visible and flags refreshing', async () => {
    const { store, resolvers } = make()
    store.refresh()
    resolvers[0]!({ ok: true, value: empty })
    await vi.waitFor(() => expect(store.getSnapshot().data).not.toBeNull())
    store.refresh()
    const during = store.getSnapshot()
    expect(during.data).not.toBeNull() // 旧数据保留
    expect(during.refreshing).toBe(true)
    resolvers[1]!({ ok: true, value: sample })
    await vi.waitFor(() => expect(store.getSnapshot().refreshing).toBe(false))
    expect(store.getSnapshot().data).toBe(sample)
    expect(store.getSnapshot().error).toBeNull()
  })

  it('refresh failure keeps data and sets error', async () => {
    const { store, resolvers } = make()
    store.refresh()
    resolvers[0]!({ ok: true, value: empty })
    await vi.waitFor(() => expect(store.getSnapshot().data).not.toBeNull())
    store.refresh()
    resolvers[1]!({ ok: false, error: { code: 'usage-stats-unavailable', message: 'x' } })
    await vi.waitFor(() => expect(store.getSnapshot().error).not.toBeNull())
    expect(store.getSnapshot().data).not.toBeNull() // 旧数据保留
    expect(store.getSnapshot().refreshing).toBe(false)
  })

  it('first-load failure keeps data null and sets error', async () => {
    const { store, resolvers } = make()
    store.refresh()
    resolvers[0]!({ ok: false, error: { code: 'usage-stats-unavailable', message: 'x' } })
    await vi.waitFor(() => expect(store.getSnapshot().error).not.toBeNull())
    expect(store.getSnapshot().data).toBeNull()
    expect(store.getSnapshot().loading).toBe(false)
  })

  it('caches per range: switching back shows cached data immediately with a silent refresh', async () => {
    const { store, resolvers, summary } = make()
    store.refresh()
    resolvers[0]!({ ok: true, value: empty })
    await vi.waitFor(() => expect(store.getSnapshot().data).not.toBeNull())
    store.setRange('7d')
    expect(store.getSnapshot().loading).toBe(true) // 7d 无缓存 → loading
    resolvers[1]!({ ok: true, value: sample })
    await vi.waitFor(() => expect(store.getSnapshot().data).toBe(sample))
    store.setRange('today') // 切回：缓存命中
    expect(store.getSnapshot().data).toBe(empty) // 立即显示缓存，无需等待
    expect(store.getSnapshot().refreshing).toBe(true) // 后台静默刷新
    expect(summary).toHaveBeenCalledTimes(3)
    resolvers[2]!({ ok: true, value: empty })
    await vi.waitFor(() => expect(store.getSnapshot().refreshing).toBe(false))
  })

  it('discards a stale response for a switched-away range', async () => {
    const { store, resolvers } = make()
    store.setRange('7d') // 7d 先发起
    store.setRange('today') // 中途切走
    resolvers[0]!({ ok: true, value: sample }) // 7d 响应后到 → 不显示
    await vi.waitFor(() => expect(store.getSnapshot().range).toBe('today'))
    expect(store.getSnapshot().data).toBeNull() // today 尚未成功 → data null
    resolvers[1]!({ ok: true, value: empty })
    await vi.waitFor(() => expect(store.getSnapshot().data).toBe(empty))
  })

  it('dedupes concurrent refreshes and reruns after settle', async () => {
    const { store, resolvers, summary } = make()
    store.refresh()
    resolvers[0]!({ ok: true, value: empty })
    await vi.waitFor(() => expect(store.getSnapshot().data).not.toBeNull())
    store.refresh() // 1 次在途
    store.refresh() // 在途期间再触发 → 只标记 rerun
    expect(summary).toHaveBeenCalledTimes(2)
    resolvers[1]!({ ok: true, value: empty })
    await vi.waitFor(() => expect(summary).toHaveBeenCalledTimes(3)) // settle 后补跑
    resolvers[2]!({ ok: true, value: empty })
    await vi.waitFor(() => expect(store.getSnapshot().refreshing).toBe(false))
  })

  it('setRange to the same range is a no-op', async () => {
    const { store, summary } = make()
    store.refresh()
    store.refresh() // 在途 → 只标记 rerun，不发起新请求
    store.setRange('today') // 同 range → no-op
    expect(summary).toHaveBeenCalledTimes(1)
  })

  it('starts with the given initial range (heatmap-style fixed windows)', async () => {
    const resolvers: Array<(r: UsageApiResult) => void> = []
    const summary = vi.fn(
      () =>
        new Promise<UsageApiResult>((res) => {
          resolvers.push(res)
        }),
    )
    const store = createSummaryStore({ summary, range: '30d' })
    store.refresh()
    expect(summary).toHaveBeenCalledWith('30d')
    resolvers[0]!({ ok: true, value: sample })
    await vi.waitFor(() => expect(store.getSnapshot().data).toBe(sample))
    expect(store.getSnapshot().range).toBe('30d')
  })

  it('auto-refresh timer fires on interval and stops at 0', async () => {
    vi.useFakeTimers()
    const { store, summary, resolvers } = make()
    store.setAutoRefreshSeconds(2)
    await vi.advanceTimersByTimeAsync(2100)
    expect(summary).toHaveBeenCalledTimes(1)
    resolvers[0]!({ ok: true, value: empty }) // settle 第一次，否则在途去重不会重复请求
    await vi.advanceTimersByTimeAsync(2000) // 下一个周期再触发
    expect(summary).toHaveBeenCalledTimes(2)
    resolvers[1]!({ ok: true, value: empty })
    store.setAutoRefreshSeconds(0)
    await vi.advanceTimersByTimeAsync(5000)
    expect(summary).toHaveBeenCalledTimes(2)
  })
})
