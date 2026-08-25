import type { Range, UsageApiResult, UsageSummary } from './usage-api'

export interface SummarySnapshot {
  range: Range
  /** 当前 range 的最近成功数据；刷新期间保留旧值（组件不卸载） */
  data: UsageSummary | null
  /** 当前 range 无数据且请求在途（仅首次打开/首次切到未缓存 range） */
  loading: boolean
  /** 有数据在屏、后台刷新在途 */
  refreshing: boolean
  /** 最近一次失败信息（首载失败=全屏错误；刷新失败=保留数据+横幅） */
  error: string | null
  /** 最近一次对当前 range 的成功时间戳（epoch ms） */
  updatedAt: number | null
}

export interface SummaryStore {
  subscribe(listener: () => void): () => void
  getSnapshot(): SummarySnapshot
  setRange(range: Range): void
  refresh(): void
  /** 自动刷新秒数；<=0 停止。改配置后重新调用即生效（无需重启组件）。 */
  setAutoRefreshSeconds(s: number): void
}

/**
 * 用量数据层：模块级单例（open-store 同款 subscribe/getSnapshot 模式）。
 * 拥有按 range 缓存、去重+重跑、过期响应丢弃、定时刷新四件事——
 * 组件只订阅快照渲染，不再管理数据生命周期。
 */
export function createSummaryStore(deps: {
  summary: (range: Range) => Promise<UsageApiResult>
  /** 初始 range；默认 today（固定窗口场景如热力图传 '30d'） */
  range?: Range
}): SummaryStore {
  let range: Range = deps.range ?? 'today'
  const cache = new Map<Range, UsageSummary>()
  let error: string | null = null
  let updatedAt: number | null = null
  let inflight = false
  let inflightRange: Range | null = null
  let rerun = false
  let timer: ReturnType<typeof setInterval> | null = null
  const listeners = new Set<() => void>()
  // 快照缓存：useSyncExternalStore 要求 getSnapshot 在状态未变时返回同一引用，
  // 否则 React 会判定 store 持续变化 → 无限重渲染。
  let snapCache: SummarySnapshot | null = null
  let snapDirty = true
  const emit = () => {
    snapDirty = true
    for (const l of [...listeners]) l()
  }

  const snapshot = (): SummarySnapshot => {
    if (!snapDirty && snapCache !== null) return snapCache
    const data = cache.get(range) ?? null
    const busy = inflight && inflightRange === range
    snapCache = {
      range,
      data,
      loading: busy && data === null,
      refreshing: busy && data !== null,
      error,
      updatedAt,
    }
    snapDirty = false
    return snapCache
  }

  const load = (target: Range): void => {
    if (inflight) {
      rerun = true
      return
    }
    inflight = true
    inflightRange = target
    emit()
    const run = async (): Promise<void> => {
      try {
        const r = await deps.summary(target)
        if (r.ok) {
          cache.set(target, r.value)
          if (target === range) {
            error = null
            updatedAt = Date.now()
          }
        } else if (target === range) {
          error = r.error.code + ': ' + r.error.message
        }
      } catch (err) {
        if (target === range) {
          error = err instanceof Error ? err.message : String(err)
        }
      } finally {
        inflight = false
        inflightRange = null
        if (rerun) {
          rerun = false
          load(range)
        }
        emit()
      }
    }
    void run()
  }

  return {
    subscribe(listener) {
      listeners.add(listener)
      return () => listeners.delete(listener)
    },
    getSnapshot: snapshot,
    setRange(r) {
      if (r === range) return
      range = r
      // 有缓存立即显示（后台静默刷新保鲜）；无缓存走 loading
      load(r)
      emit()
    },
    refresh() {
      load(range)
    },
    setAutoRefreshSeconds(s) {
      if (timer !== null) {
        clearInterval(timer)
        timer = null
      }
      if (s > 0) {
        timer = setInterval(() => void load(range), s * 1000)
      }
    },
  }
}
