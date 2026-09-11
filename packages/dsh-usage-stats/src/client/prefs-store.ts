import type { ChartMetric, ChartType, TokenUnit } from './charts'
import type { PriceView, UiPrefs, UsageStatsConfigLike } from './card-model'

export interface PrefsSnapshot extends UiPrefs {
  /** 配置已加载（持久值已应用；false = 显示默认值） */
  ready: boolean
  /** 配置加载失败（默认值在屏，retry() 可重试） */
  loadFailed: boolean
  /** 最近一次偏好保存失败（本地值保留，save() 可重试） */
  saveFailed: boolean
}

export interface PrefsStore {
  subscribe(listener: () => void): () => void
  getSnapshot(): PrefsSnapshot
  setMetric(v: ChartMetric): void
  setUnit(v: TokenUnit): void
  setChart(v: ChartType): void
  setPriceView(v: PriceView): void
  /** 重新加载配置（加载失败后重试） */
  retry(): void
  /** 重试持久化当前值（保存失败后重试） */
  save(): void
}

export const DEFAULT_PREFS: UiPrefs = {
  metric: 'cost',
  unit: 'km',
  chart: 'bar',
  priceView: 'lines',
}

export function createPrefsStore(deps: {
  get: () => Promise<UsageStatsConfigLike | null>
  set: (ui: UiPrefs) => Promise<boolean>
}): PrefsStore {
  let ready = false
  let loadFailed = false
  let saveFailed = false
  let prefs: UiPrefs = { ...DEFAULT_PREFS }
  let pending: UiPrefs | null = null
  let saving = false
  const listeners = new Set<() => void>()
  // 快照缓存：useSyncExternalStore 要求未变时返回同一引用
  let snapCache: PrefsSnapshot | null = null
  let snapDirty = true
  const emit = () => {
    snapDirty = true
    for (const l of [...listeners]) l()
  }

  const snapshot = (): PrefsSnapshot => {
    if (!snapDirty && snapCache !== null) return snapCache
    snapCache = { ...prefs, ready, loadFailed, saveFailed }
    snapDirty = false
    return snapCache
  }

  const load = async (): Promise<void> => {
    try {
      const cfg = await deps.get()
      if (cfg === null) {
        loadFailed = true
        ready = false
      } else {
        const ui = cfg.ui
        if (ui !== undefined) {
          prefs = {
            metric: ui.metric ?? 'cost',
            unit: ui.unit ?? 'km',
            chart: ui.chart ?? 'bar',
            priceView: ui.priceView === 'table' ? 'table' : 'lines',
          }
        }
        ready = true
        loadFailed = false
      }
    } catch {
      loadFailed = true
      ready = false
    }
    emit()
  }
  void load()

  const flush = async (): Promise<void> => {
    if (saving || pending === null) return
    saving = true
    const ui = pending
    pending = null
    try {
      const ok = await deps.set(ui)
      saveFailed = !ok
    } catch {
      saveFailed = true
    } finally {
      saving = false
      if (pending !== null) void flush()
      emit()
    }
  }

  const setPref = (patch: Partial<UiPrefs>): void => {
    prefs = { ...prefs, ...patch }
    pending = prefs
    void flush()
    emit()
  }

  return {
    subscribe(listener) {
      listeners.add(listener)
      return () => listeners.delete(listener)
    },
    getSnapshot: snapshot,
    setMetric: (v) => setPref({ metric: v }),
    setUnit: (v) => setPref({ unit: v }),
    setChart: (v) => setPref({ chart: v }),
    setPriceView: (v) => setPref({ priceView: v }),
    retry() {
      void load()
    },
    save() {
      pending = prefs
      void flush()
      emit()
    },
  }
}
