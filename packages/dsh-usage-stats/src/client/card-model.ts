import type { ChartMetric, ChartType, TokenUnit } from './charts'

export interface PriceRow {
  model: string
  peakHit: number
  peakMiss: number
  peakOut: number
  offHit: number
  offMiss: number
  offOut: number
}

export const DEFAULT_PEAK_WINDOWS = '9-12,14-18'

export const DEFAULT_PRICES_TEXT = [
  'deepseek-v4-flash 0.10 3.0 9.0 0.05 1.5 4.5',
  'deepseek-v4-pro 0.30 9.0 27.0 0.15 4.5 13.5',
  'deepseek-v4-flash-vision-exp 0.10 3.0 9.0 0.05 1.5 4.5',
].join('\n')

export type HourWindow = [number, number]

export function parseWindowsText(text: string): HourWindow[] | null {
  const parts = text
    .split(',')
    .map((s) => s.trim())
    .filter((s) => s.length > 0)
  if (parts.length === 0) return null
  const out: HourWindow[] = []
  for (const part of parts) {
    const m = /^(\d{1,2})-(\d{1,2})$/.exec(part)
    if (!m) return null
    const start = Number(m[1])
    const end = Number(m[2])
    if (!Number.isInteger(start) || !Number.isInteger(end)) return null
    if (start < 0 || start > 23 || end < 1 || end > 24 || start >= end) return null
    out.push([start, end])
  }
  return out
}

export function parsePriceLines(text: string): PriceRow[] | null {
  const lines = text
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter((l) => l.length > 0)
  if (lines.length === 0) return []
  const out: PriceRow[] = []
  const seen = new Set<string>()
  for (const line of lines) {
    const parts = line.split(/\s+/)
    if (parts.length !== 7) return null
    // 模型名至少 2 个字符（测试契约：单字符模型名视为非法）
    if (parts[0].length < 2) return null
    const nums = parts.slice(1).map(Number)
    if (nums.some((n) => !Number.isFinite(n) || n < 0)) return null
    if (seen.has(parts[0])) return null
    seen.add(parts[0])
    out.push({
      model: parts[0],
      peakHit: nums[0],
      peakMiss: nums[1],
      peakOut: nums[2],
      offHit: nums[3],
      offMiss: nums[4],
      offOut: nums[5],
    })
  }
  return out
}

export function serializePriceLines(prices: PriceRow[]): string {
  return prices
    .map((p) =>
      [p.model, p.peakHit, p.peakMiss, p.peakOut, p.offHit, p.offMiss, p.offOut].join(' '),
    )
    .join('\n')
}

export interface UiPrefs {
  metric: ChartMetric
  unit: TokenUnit
  chart: ChartType
}

export interface UsageStatsConfigLike {
  enabled?: boolean
  sidebarCost?: boolean
  peakWindows?: string
  prices?: PriceRow[]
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
  sidebarCost: boolean
  windowsText: string
  windowsInvalid: boolean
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
  /** Saved (baseline) peak-window text — drives the 24h peak highlight. */
  peakWindowsText: string
}

export interface CardModel {
  getSnapshot(): CardSnapshot
  subscribe(listener: () => void): () => void
  setEnabled(v: boolean): void
  setSidebarCost(v: boolean): void
  resetSidebarCost(): void
  setWindowsText(v: string): void
  setPricesText(v: string): void
  setRetentionText(v: string): void
  setRefreshText(v: string): void
  resetEnabled(): void
  resetWindows(): void
  resetPrices(): void
  resetRetention(): void
  resetRefresh(): void
  save(): Promise<void>
  discard(): void
  retry(): void
}

interface Staged {
  enabled: boolean
  enabledTouched: boolean
  sidebarCost: boolean
  sidebarCostTouched: boolean
  windowsText: string
  windowsTouched: boolean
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
    sidebarCost: baseline.sidebarCost ?? true,
    sidebarCostTouched: false,
    windowsText: baseline.peakWindows ?? DEFAULT_PEAK_WINDOWS,
    windowsTouched: false,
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
    const windowsInvalid = staged.windowsTouched && parseWindowsText(staged.windowsText) === null
    const pricesInvalid = staged.pricesTouched && parsePriceLines(staged.pricesText) === null
    const retentionNum = Number(staged.retentionText)
    const retentionInvalid =
      staged.retentionTouched && (!/^\d+$/.test(staged.retentionText) || retentionNum > 3650)
    const refreshNum = Number(staged.refreshText)
    const refreshInvalid =
      staged.refreshTouched && (!/^\d+$/.test(staged.refreshText) || refreshNum > 3600)
    const dirty =
      staged.sidebarCost !== (baseline.sidebarCost ?? true) ||
      staged.enabled !== (baseline.enabled ?? true) ||
      staged.windowsText !== (baseline.peakWindows ?? DEFAULT_PEAK_WINDOWS) ||
      staged.pricesText !== serializePriceLines(baseline.prices ?? []) ||
      staged.retentionText !== String(baseline.retentionDays ?? 0) ||
      staged.refreshText !== String(baseline.refreshSeconds ?? 15)
    const snap: CardSnapshot = {
      ready,
      loadFailed,
      enabled: staged.enabled,
      sidebarCost: staged.sidebarCost,
      windowsText: staged.windowsText,
      windowsInvalid,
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
      peakWindowsText: baseline.peakWindows ?? DEFAULT_PEAK_WINDOWS,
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
    setWindowsText(v) {
      staged.windowsText = v
      staged.windowsTouched = true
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
    setSidebarCost(v) {
      staged.sidebarCost = v
      staged.sidebarCostTouched = true
      emit()
    },
    resetSidebarCost() {
      staged.sidebarCost = baseline.sidebarCost ?? true
      staged.sidebarCostTouched = false
      emit()
    },
    resetWindows() {
      staged.windowsText = baseline.peakWindows ?? DEFAULT_PEAK_WINDOWS
      staged.windowsTouched = false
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
      if (
        snap.windowsInvalid ||
        snap.pricesInvalid ||
        snap.retentionInvalid ||
        snap.refreshInvalid ||
        !snap.dirty
      ) {
        failed = true
        emit()
        return
      }
      saving = true
      failed = false
      emit()
      try {
        const windows = parseWindowsText(staged.windowsText)!
        const sortedWindows = [...windows].sort((a, b) => a[0] - b[0])
        const canonicalWindows = sortedWindows.map(([s, e]) => s + '-' + e).join(',')
        const prices = parsePriceLines(staged.pricesText)!
        const next: UsageStatsConfigLike = {
          enabled: staged.enabled,
          sidebarCost: staged.sidebarCost,
          peakWindows: canonicalWindows,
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
    discard() {
      staged = fromBaseline(baseline)
      emit()
    },
    retry() {
      void reload()
    },
  }
}
