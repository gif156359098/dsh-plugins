export interface PriceRow {
  model: string
  peakHit: number
  peakMiss: number
  peakOut: number
  offHit: number
  offMiss: number
  offOut: number
}

export const DEFAULT_PEAK_WINDOWS = "9-12,14-18"

export const DEFAULT_PRICES_TEXT = [
  "deepseek-v4-flash 0.10 3.0 9.0 0.05 1.5 4.5",
  "deepseek-v4-pro 0.30 9.0 27.0 0.15 4.5 13.5",
].join("\n")

export type HourWindow = [number, number]

export function parseWindowsText(text: string): HourWindow[] | null {
  const parts = text.split(",").map((s) => s.trim()).filter((s) => s.length > 0)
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
  const lines = text.split(/\r?\n/).map((l) => l.trim()).filter((l) => l.length > 0)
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
    out.push({ model: parts[0], peakHit: nums[0], peakMiss: nums[1], peakOut: nums[2], offHit: nums[3], offMiss: nums[4], offOut: nums[5] })
  }
  return out
}

export function serializePriceLines(prices: PriceRow[]): string {
  return prices
    .map((p) => [p.model, p.peakHit, p.peakMiss, p.peakOut, p.offHit, p.offMiss, p.offOut].join(" "))
    .join("\n")
}

export interface UsageStatsConfigLike {
  enabled?: boolean
  peakWindows?: string
  prices?: PriceRow[]
  retentionDays?: number
  refreshSeconds?: number
}

export interface ScopeLike {
  getSnapshot(): { status: string; value?: UsageStatsConfigLike; base?: unknown; user?: unknown; writable: boolean }
  subscribe(listener: () => void): () => void
  set(field: string, value: unknown): Promise<unknown>
  unset(field: string): Promise<unknown>
}

export interface CardSnapshot {
  ready: boolean
  writable: boolean
  enabled: boolean
  enabledOverridden: boolean
  windowsText: string
  windowsInvalid: boolean
  windowsOverridden: boolean
  pricesText: string
  pricesInvalid: boolean
  pricesOverridden: boolean
  retentionText: string
  retentionInvalid: boolean
  retentionOverridden: boolean
  refreshText: string
  refreshInvalid: boolean
  refreshOverridden: boolean
  dirty: boolean
  saving: boolean
  failed: boolean
}

export interface CardModel {
  getSnapshot(): CardSnapshot
  subscribe(listener: () => void): () => void
  setEnabled(v: boolean): void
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
}

function isOverridden(user: unknown, key: string): boolean {
  return typeof user === "object" && user !== null && Object.prototype.hasOwnProperty.call(user, key)
}

export function createCardModel(scope: ScopeLike): CardModel {
  let baseline: UsageStatsConfigLike = {}
  let staged: {
    enabled: boolean
    enabledTouched: boolean
    windowsText: string
    windowsTouched: boolean
    pricesText: string
    pricesTouched: boolean
    retentionText: string
    retentionTouched: boolean
    refreshText: string
    refreshTouched: boolean
  }
  let saving = false
  let failed = false
  const listeners = new Set<() => void>()
  let snapCache: CardSnapshot | null = null
  let snapDirty = true
  const emit = () => { snapDirty = true; for (const l of [...listeners]) l() }

  const seed = () => {
    const snap = scope.getSnapshot()
    const v = snap.value ?? {}
    baseline = {
      enabled: v.enabled ?? true,
      peakWindows: v.peakWindows ?? DEFAULT_PEAK_WINDOWS,
      prices: v.prices ?? [],
      retentionDays: v.retentionDays ?? 0,
      refreshSeconds: v.refreshSeconds ?? 15,
    }
    staged = {
      enabled: baseline.enabled!,
      enabledTouched: false,
      windowsText: baseline.peakWindows!,
      windowsTouched: false,
      pricesText: serializePriceLines(baseline.prices!),
      pricesTouched: false,
      retentionText: String(baseline.retentionDays!),
      retentionTouched: false,
      refreshText: String(baseline.refreshSeconds!),
      refreshTouched: false,
    }
    failed = false
    emit()
  }

  seed()
  scope.subscribe(() => {
    const s = scope.getSnapshot()
    if (s.status !== "ready") return
    seed()
  })

  const current = (): CardSnapshot => {
    if (!snapDirty && snapCache !== null) return snapCache
    const s = scope.getSnapshot()
    const windowsInvalid = staged.windowsTouched && parseWindowsText(staged.windowsText) === null
    const pricesInvalid = staged.pricesTouched && parsePriceLines(staged.pricesText) === null
    const retentionNum = Number(staged.retentionText)
    const retentionInvalid = staged.retentionTouched && (!/^\d+$/.test(staged.retentionText) || retentionNum > 3650)
    const refreshNum = Number(staged.refreshText)
    const refreshInvalid = staged.refreshTouched && (!/^\d+$/.test(staged.refreshText) || refreshNum > 3600)
    const dirty =
      staged.enabled !== baseline.enabled ||
      staged.windowsText !== baseline.peakWindows ||
      staged.pricesText !== serializePriceLines(baseline.prices!) ||
      staged.retentionText !== String(baseline.retentionDays) ||
      staged.refreshText !== String(baseline.refreshSeconds)
    const user = s.user
    const snap: CardSnapshot = {
      ready: s.status === "ready",
      writable: s.writable,
      enabled: staged.enabled,
      enabledOverridden: isOverridden(user, "enabled"),
      windowsText: staged.windowsText,
      windowsInvalid,
      windowsOverridden: isOverridden(user, "peakWindows"),
      pricesText: staged.pricesText,
      pricesInvalid,
      pricesOverridden: isOverridden(user, "prices"),
      retentionText: staged.retentionText,
      retentionInvalid,
      retentionOverridden: isOverridden(user, "retentionDays"),
      refreshText: staged.refreshText,
      refreshInvalid,
      refreshOverridden: isOverridden(user, "refreshSeconds"),
      dirty,
      saving,
      failed,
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
      staged.enabled = baseline.enabled!
      staged.enabledTouched = false
      emit()
    },
    resetWindows() {
      staged.windowsText = baseline.peakWindows!
      staged.windowsTouched = false
      emit()
    },
    resetPrices() {
      staged.pricesText = serializePriceLines(baseline.prices!)
      staged.pricesTouched = false
      emit()
    },
    resetRetention() {
      staged.retentionText = String(baseline.retentionDays)
      staged.retentionTouched = false
      emit()
    },
    resetRefresh() {
      staged.refreshText = String(baseline.refreshSeconds)
      staged.refreshTouched = false
      emit()
    },
    async save() {
      const snap = current()
      if (snap.windowsInvalid || snap.pricesInvalid || snap.retentionInvalid || snap.refreshInvalid || !snap.dirty) {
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
        const canonicalWindows = sortedWindows.map(([s, e]) => s + "-" + e).join(",")
        const prices = parsePriceLines(staged.pricesText)!
        const writes: Array<[string, unknown]> = [
          ["enabled", staged.enabled],
          ["peakWindows", canonicalWindows],
          ["prices", prices],
          ["retentionDays", Number(staged.retentionText)],
          ["refreshSeconds", Number(staged.refreshText)],
        ]
        for (const [field, value] of writes) {
          await scope.set(field, value)
        }
        staged.windowsText = canonicalWindows
        staged.pricesText = serializePriceLines(prices)
        staged.windowsTouched = false
        staged.pricesTouched = false
        staged.retentionTouched = false
        staged.refreshTouched = false
        staged.enabledTouched = false
        baseline = {
          enabled: staged.enabled,
          peakWindows: canonicalWindows,
          prices,
          retentionDays: Number(staged.retentionText),
          refreshSeconds: Number(staged.refreshText),
        }
      } catch {
        failed = true
      } finally {
        saving = false
        emit()
      }
    },
    discard() {
      seed()
    },
  }
}
