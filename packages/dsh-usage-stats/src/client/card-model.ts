import {
  formatKey,
  parsePeakWindows,
  parsePriceLines,
  parsePriceLinesDetailed,
  serializePriceLines,
  type HourWindow,
  type PriceRule,
} from '../shared/price-rules'
import type { ChartMetric, ChartType, TokenUnit } from './format'

// 文本解析/序列化统一由 shared 提供（host 与 client 同一份实现）；此处 re-export
// 让既有 client 调用点（sync-dialog、测试）的 import 保持不变。
export { formatKey, parsePriceLines, parsePriceLinesDetailed, serializePriceLines }
export type { HourWindow, PriceRule }

/** 兼容别名：client 侧历史名称，语义已与 shared 的 `PriceRule` 一致（设计 §4.2）。
 * 新代码请直接用 `PriceRule`。 */
export type PriceRow = PriceRule

/**
 * 从价格表推导 24h 高峰高亮窗口：收集所有规则带时段（hours 非空）的
 * 时段并集（排序、重叠/衔接合并）。任何规则都不带时段 → 空串
 * （第三方全天同价 → 24h 图不高亮，避免误导）。
 */
export function deriveWindowsText(prices: readonly PriceRule[]): string {
  const all: HourWindow[] = []
  for (const p of prices) {
    if (p.hours === '') continue
    const win = parsePeakWindows(p.hours)
    if (win === null) continue
    all.push(...win)
  }
  if (all.length === 0) return ''
  const sorted = [...all].sort((a, b) => a[0] - b[0] || a[1] - b[1])
  const merged: HourWindow[] = []
  for (const [s, e] of sorted) {
    const last = merged[merged.length - 1]
    if (last !== undefined && s <= last[1]) last[1] = Math.max(last[1], e)
    else merged.push([s, e])
  }
  return merged.map(([s, e]) => s + '-' + e).join(',')
}

export type PriceView = 'lines' | 'table'

export interface UiPrefs {
  metric: ChartMetric
  unit: TokenUnit
  chart: ChartType
  priceView: PriceView
}

export type SidebarMetric = 'cost' | 'tokens' | 'off'

export interface UsageStatsConfigLike {
  enabled?: boolean
  sidebarMetric?: SidebarMetric
  prices?: PriceRule[]
  retentionDays?: number
  refreshSeconds?: number
  ui?: UiPrefs
}

/**
 * Config persistence behind the card model: backed by the plugin's own
 * /usage-stats/config route (host ConfigStore) — no settings namespace, no
 * CLI allowlist patch.
 */
export interface ConfigBackend {
  get(): Promise<UsageStatsConfigLike | null>
  set(config: UsageStatsConfigLike): Promise<boolean>
}

export interface CardSnapshot {
  ready: boolean
  loadFailed: boolean
  enabled: boolean
  /** 侧栏显示三态（'cost' | 'tokens' | 'off'）——trigger 的读数口径。 */
  sidebarMetric: SidebarMetric
  /** 兼容旧字段：仅表示"要不要显示"，等价于 sidebarMetric !== 'off'。 */
  sidebarCost: boolean
  pricesText: string
  pricesInvalid: boolean
  retentionText: string
  retentionInvalid: boolean
  refreshText: string
  refreshInvalid: boolean
  dirty: boolean
  saving: boolean
  failed: boolean
  /** Saved (baseline) auto-refresh seconds — drives the dashboard interval. */
  refreshSeconds: number
  /** Saved (baseline) price-table derived window text — drives the 24h peak highlight.
   * 空串 = 价格表无任何带时段规则（第三方全天同价 → 不高亮）。 */
  priceWindowsText: string
}

export interface CardModel {
  getSnapshot(): CardSnapshot
  subscribe(listener: () => void): () => void
  setEnabled(v: boolean): void
  setSidebarCost(v: boolean): void
  resetSidebarCost(): void
  setPricesText(v: string): void
  setRetentionText(v: string): void
  setRefreshText(v: string): void
  resetEnabled(): void
  resetPrices(): void
  resetRetention(): void
  resetRefresh(): void
  save(): Promise<void>
  /** AI 同步价格表确认入口：填入文本；其他字段有效时立即保存，否则仅待存。
   * 返回 'saved'（已保存）/ 'staged'（仅填入，其他字段无效）/ 'failed'（写入失败）。 */
  replacePrices(text: string): Promise<'saved' | 'staged' | 'failed'>
  discard(): void
  retry(): void
}

interface Staged {
  enabled: boolean
  enabledTouched: boolean
  sidebarMetric: SidebarMetric
  sidebarMetricTouched: boolean
  pricesText: string
  pricesTouched: boolean
  retentionText: string
  retentionTouched: boolean
  refreshText: string
  refreshTouched: boolean
}

function fromBaseline(baseline: UsageStatsConfigLike): Staged {
  return {
    enabled: baseline.enabled ?? true,
    enabledTouched: false,
    sidebarMetric: baseline.sidebarMetric ?? 'tokens',
    sidebarMetricTouched: false,
    pricesText: serializePriceLines(baseline.prices ?? []),
    pricesTouched: false,
    retentionText: String(baseline.retentionDays ?? 0),
    retentionTouched: false,
    refreshText: String(baseline.refreshSeconds ?? 15),
    refreshTouched: false,
  }
}

export function createCardModel(backend: ConfigBackend): CardModel {
  let ready = false
  let loadFailed = false
  let baseline: UsageStatsConfigLike = {}
  let staged: Staged = fromBaseline({})
  let saving = false
  let failed = false
  const listeners = new Set<() => void>()
  let snapCache: CardSnapshot | null = null
  let snapDirty = true
  const emit = () => {
    snapDirty = true
    for (const l of [...listeners]) l()
  }

  const reload = async () => {
    try {
      const value = await backend.get()
      if (value === null) {
        loadFailed = true
        ready = false
      } else {
        baseline = value
        staged = fromBaseline(value)
        ready = true
        loadFailed = false
      }
    } catch {
      loadFailed = true
      ready = false
    }
    emit()
  }
  void reload()

  const current = (): CardSnapshot => {
    if (!snapDirty && snapCache !== null) return snapCache
    const pricesInvalid = staged.pricesTouched && parsePriceLines(staged.pricesText) === null
    const retentionNum = Number(staged.retentionText)
    const retentionInvalid =
      staged.retentionTouched && (!/^\d+$/.test(staged.retentionText) || retentionNum > 3650)
    const refreshNum = Number(staged.refreshText)
    const refreshInvalid =
      staged.refreshTouched && (!/^\d+$/.test(staged.refreshText) || refreshNum > 3600)
    const dirty =
      staged.sidebarMetric !== (baseline.sidebarMetric ?? 'tokens') ||
      staged.enabled !== (baseline.enabled ?? true) ||
      staged.pricesText !== serializePriceLines(baseline.prices ?? []) ||
      staged.retentionText !== String(baseline.retentionDays ?? 0) ||
      staged.refreshText !== String(baseline.refreshSeconds ?? 15)
    const snap: CardSnapshot = {
      ready,
      loadFailed,
      enabled: staged.enabled,
      sidebarMetric: staged.sidebarMetric,
      sidebarCost: staged.sidebarMetric !== 'off',
      pricesText: staged.pricesText,
      pricesInvalid,
      retentionText: staged.retentionText,
      retentionInvalid,
      refreshText: staged.refreshText,
      refreshInvalid,
      dirty,
      saving,
      failed,
      refreshSeconds: baseline.refreshSeconds ?? 15,
      priceWindowsText: deriveWindowsText(baseline.prices ?? []),
    }
    snapCache = snap
    snapDirty = false
    return snap
  }

  return {
    getSnapshot: current,
    subscribe(listener) {
      listeners.add(listener)
      return () => listeners.delete(listener)
    },
    setEnabled(v) {
      staged.enabled = v
      staged.enabledTouched = true
      emit()
    },
    setPricesText(v) {
      staged.pricesText = v
      staged.pricesTouched = true
      emit()
    },
    setRetentionText(v) {
      staged.retentionText = v
      staged.retentionTouched = true
      emit()
    },
    setRefreshText(v) {
      staged.refreshText = v
      staged.refreshTouched = true
      emit()
    },
    resetEnabled() {
      staged.enabled = baseline.enabled ?? true
      staged.enabledTouched = false
      emit()
    },
    // 布尔开关 ↔ 三态：关掉记 'off'，再打开恢复原选择（首次打开落 'tokens'）
    setSidebarCost(v) {
      staged.sidebarMetric = v
        ? staged.sidebarMetric === 'off'
          ? 'tokens'
          : staged.sidebarMetric
        : 'off'
      staged.sidebarMetricTouched = true
      emit()
    },
    resetSidebarCost() {
      staged.sidebarMetric = baseline.sidebarMetric ?? 'tokens'
      staged.sidebarMetricTouched = false
      emit()
    },
    resetPrices() {
      staged.pricesText = serializePriceLines(baseline.prices ?? [])
      staged.pricesTouched = false
      emit()
    },
    resetRetention() {
      staged.retentionText = String(baseline.retentionDays ?? 0)
      staged.retentionTouched = false
      emit()
    },
    resetRefresh() {
      staged.refreshText = String(baseline.refreshSeconds ?? 15)
      staged.refreshTouched = false
      emit()
    },
    async save() {
      const snap = current()
      if (snap.pricesInvalid || snap.retentionInvalid || snap.refreshInvalid || !snap.dirty) {
        failed = true
        emit()
        return
      }
      saving = true
      failed = false
      emit()
      try {
        const prices = parsePriceLines(staged.pricesText)!
        const next: UsageStatsConfigLike = {
          enabled: staged.enabled,
          sidebarMetric: staged.sidebarMetric,
          prices,
          retentionDays: Number(staged.retentionText),
          refreshSeconds: Number(staged.refreshText),
        }
        const ok = await backend.set(next)
        if (!ok) {
          failed = true
        } else {
          baseline = next
          staged = fromBaseline(next)
        }
      } catch {
        failed = true
      } finally {
        saving = false
        emit()
      }
    },
    async replacePrices(text) {
      // 与 save 相同的写集路径：非 dirty / 无效字段时不落盘。
      staged.pricesText = text
      staged.pricesTouched = true
      emit()
      const snap = current()
      if (snap.retentionInvalid || snap.refreshInvalid) {
        // 其他字段未修好：仅填入价格文本（保持 dirty），由用户修正后保存。
        return 'staged'
      }
      if (snap.pricesInvalid || !snap.dirty) {
        failed = true
        emit()
        return 'failed'
      }
      saving = true
      failed = false
      emit()
      try {
        const prices = parsePriceLines(staged.pricesText)!
        const next: UsageStatsConfigLike = {
          enabled: staged.enabled,
          sidebarMetric: staged.sidebarMetric,
          prices,
          retentionDays: Number(staged.retentionText),
          refreshSeconds: Number(staged.refreshText),
        }
        const ok = await backend.set(next)
        if (!ok) {
          failed = true
          return 'failed'
        }
        baseline = next
        staged = fromBaseline(next)
        return 'saved'
      } catch {
        failed = true
        return 'failed'
      } finally {
        saving = false
        emit()
      }
    },
    discard() {
      staged = fromBaseline(baseline)
      emit()
    },
    retry() {
      void reload()
    },
  }
}
