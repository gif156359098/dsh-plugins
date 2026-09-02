import type { ChartMetric, ChartType, TokenUnit } from './charts'

/** 与 host pricing.ts 的 PriceRule 结构一致（client 双面包，各自实现解析）。
 * days 星期标记：daily | weekday | weekend | mon..sun | mon-fri | sat-sun | 逗号组合；
 * hours 时段（9-12,14-18），空串 = 全天。 */
export interface PriceRow {
  model: string
  days: string
  hours: string
  hit: number
  miss: number
  out: number
}

export const DEFAULT_PEAK_WINDOWS = '9-12,14-18'

export const DEFAULT_PRICES_TEXT = [
  'deepseek-v4-flash weekday 9-12,14-18 0.10 3.0 9.0',
  'deepseek-v4-flash daily 0.05 1.5 4.5',
  'deepseek-v4-pro weekday 9-12,14-18 0.30 9.0 27.0',
  'deepseek-v4-pro daily 0.15 4.5 13.5',
  'deepseek-v4-flash-vision-exp weekday 9-12,14-18 0.10 3.0 9.0',
  'deepseek-v4-flash-vision-exp daily 0.05 1.5 4.5',
].join('\n')

export type HourWindow = [number, number]

/** bit0=周一 ... bit6=周日（与 host 端一致）。 */
const DAY_INDEX: Record<string, number> = {
  mon: 0,
  tue: 1,
  wed: 2,
  thu: 3,
  fri: 4,
  sat: 5,
  sun: 6,
}

const DAY_NAMES = ['mon', 'tue', 'wed', 'thu', 'fri', 'sat', 'sun'] as const

export const ALL_DAYS_MASK = 0b1111111

/** 解析星期标记文本 → bitmask；非法 → null（与 host parseDays 保持一致）。 */
export function parseDays(text: string): number | null {
  const s = text.trim().toLowerCase()
  if (s === '') return null
  if (s === 'daily') return ALL_DAYS_MASK
  if (s === 'weekday' || s === 'mon-fri') return 0b0011111
  if (s === 'weekend' || s === 'sat-sun') return 0b1110000
  let mask = 0
  for (const partText of s.split(',')) {
    const part = partText.trim()
    if (part === '') return null
    const range = /^([a-z]{3})-([a-z]{3})$/.exec(part)
    if (range !== null) {
      const a = DAY_INDEX[range[1]]
      const b = DAY_INDEX[range[2]]
      if (a === undefined || b === undefined || a > b) return null
      for (let i = a; i <= b; i++) mask |= 1 << i
      continue
    }
    const single = DAY_INDEX[part]
    if (single === undefined) return null
    mask |= 1 << single
  }
  return mask
}

/** bitmask → 规范化星期文本（与 host canonicalDays 一致）。 */
export function canonicalDays(mask: number): string {
  if (mask === 0 || mask === ALL_DAYS_MASK) return 'daily'
  if (mask === 0b0011111) return 'weekday'
  if (mask === 0b1110000) return 'weekend'
  const parts: string[] = []
  let i = 0
  while (i < 7) {
    if ((mask & (1 << i)) === 0) {
      i++
      continue
    }
    const start = i
    while (i < 7 && (mask & (1 << i)) !== 0) i++
    const end = i - 1
    parts.push(start === end ? DAY_NAMES[start] : DAY_NAMES[start] + '-' + DAY_NAMES[end])
  }
  return parts.join(',')
}

/** 时段文本规范化：排序窗口并重排为 's-e,s-e'；空串原样返回。 */
function canonicalHoursText(text: string): string {
  if (text === '') return ''
  const windows = parseWindowsText(text)
  if (windows === null) return text
  const sorted = [...windows].sort((a, b) => a[0] - b[0])
  return sorted.map(([s, e]) => s + '-' + e).join(',')
}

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

/**
 * 解析价格表文本（每行一条规则）：
 *   MODEL [DAYS] [HOURS] HIT MISS OUT
 * 中段 token（DAYS/HOURS）个数 0~1~2，按语义消歧：
 *   0 个          → days=daily、hours 全天
 *   1 个          → 可作星期（parseDays 命中）或时段（window 命中）：
 *                   前者 days，后者 days=daily + hours
 *   2 个          → 第一个为星期、第二个为时段
 *   其他          → 非法
 * 同一模型允许多行（不同时间多条规则）；任一行非法 → 整体 null。
 * 返回规则已规范化（days/hours canonical，排序去重）。
 */
export function parsePriceLines(text: string): PriceRow[] | null {
  const lines = text
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter((l) => l.length > 0)
  if (lines.length === 0) return []
  const out: PriceRow[] = []
  for (const line of lines) {
    const parts = line.split(/\s+/)
    // 模型名至少 2 个字符（测试契约：单字符模型名视为非法）
    if (parts[0].length < 2) return null
    if (parts.length < 4) return null // model + 至少 3 个数字
    const mid = parts.slice(1, -3)
    if (mid.length > 2) return null
    let days = 'daily'
    let hours = ''
    if (mid.length === 1) {
      const dm = parseDays(mid[0])
      if (dm !== null) {
        days = canonicalDays(dm)
      } else if (parseWindowsText(mid[0]) !== null) {
        hours = canonicalHoursText(mid[0])
      } else {
        return null
      }
    } else if (mid.length === 2) {
      const dm = parseDays(mid[0])
      if (dm === null || parseWindowsText(mid[1]) === null) return null
      days = canonicalDays(dm)
      hours = canonicalHoursText(mid[1])
    }
    const nums = parts.slice(-3).map(Number)
    if (nums.some((n) => !Number.isFinite(n) || n < 0)) return null
    out.push({ model: parts[0], days, hours, hit: nums[0], miss: nums[1], out: nums[2] })
  }
  return out
}

export function serializePriceLines(prices: PriceRow[]): string {
  return prices
    .map((p) => {
      const head = [p.model, p.days]
      const tail = [p.hit, p.miss, p.out]
      return [...head, ...(p.hours !== '' ? [p.hours] : []), ...tail].join(' ')
    })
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
  /** AI 同步价格表确认入口：填入文本；其他字段有效时立即保存，否则仅待存。
   * 返回 'saved'（已保存）/ 'staged'（仅填入，其他字段无效）/ 'failed'（写入失败）。 */
  replacePrices(text: string): Promise<'saved' | 'staged' | 'failed'>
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
    async replacePrices(text) {
      // 与 save 相同的写集路径：非 dirty / 无效字段时不落盘。
      staged.pricesText = text
      staged.pricesTouched = true
      emit()
      const snap = current()
      if (snap.windowsInvalid || snap.retentionInvalid || snap.refreshInvalid) {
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
