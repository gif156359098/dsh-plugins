import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { dirname } from 'node:path'
import { DEFAULT_PEAK_WINDOWS, DEFAULT_PRICES, parsePeakWindows, type PriceRow } from './pricing'

export interface UiPrefs {
  metric: 'cost' | 'tokens'
  unit: 'km' | 'cn'
  chart: 'bar' | 'line'
}

export interface UsageStatsConfig {
  enabled: boolean
  sidebarCost: boolean
  peakWindows: string
  prices: PriceRow[]
  retentionDays: number
  refreshSeconds: number
  ui: UiPrefs
}

export const DEFAULT_CONFIG: UsageStatsConfig = {
  enabled: true,
  sidebarCost: true,
  peakWindows: DEFAULT_PEAK_WINDOWS,
  prices: DEFAULT_PRICES,
  retentionDays: 0,
  refreshSeconds: 15,
  ui: { metric: 'cost', unit: 'km', chart: 'bar' },
}

function intIn(value: unknown, max: number, fallback: number): number {
  return typeof value === 'number' && Number.isInteger(value) && value >= 0 && value <= max
    ? value
    : fallback
}

function priceRow(value: unknown): PriceRow | null {
  if (typeof value !== 'object' || value === null) return null
  const r = value as Record<string, unknown>
  if (typeof r.model !== 'string' || r.model.length === 0) return null
  const keys = ['peakHit', 'peakMiss', 'peakOut', 'offHit', 'offMiss', 'offOut'] as const
  const nums = keys.map((k) => r[k])
  if (nums.some((n) => typeof n !== 'number' || !Number.isFinite(n) || n < 0)) return null
  return {
    model: r.model,
    peakHit: nums[0] as number,
    peakMiss: nums[1] as number,
    peakOut: nums[2] as number,
    offHit: nums[3] as number,
    offMiss: nums[4] as number,
    offOut: nums[5] as number,
  }
}

function uiPrefs(value: unknown): UiPrefs {
  const p = (typeof value === 'object' && value !== null ? value : {}) as Record<string, unknown>
  return {
    metric: p.metric === 'tokens' ? 'tokens' : 'cost',
    unit: p.unit === 'cn' ? 'cn' : 'km',
    chart: p.chart === 'line' ? 'line' : 'bar',
  }
}

/** Coerce arbitrary (possibly hand-edited) input into a valid config. */
export function normalizeConfig(partial: unknown): UsageStatsConfig {
  const p = (typeof partial === 'object' && partial !== null ? partial : {}) as Record<
    string,
    unknown
  >
  const prices = Array.isArray(p.prices)
    ? p.prices.map(priceRow).filter((r): r is PriceRow => r !== null)
    : []
  const peakWindows =
    typeof p.peakWindows === 'string' && parsePeakWindows(p.peakWindows) !== null
      ? p.peakWindows
      : DEFAULT_CONFIG.peakWindows
  return {
    enabled: typeof p.enabled === 'boolean' ? p.enabled : DEFAULT_CONFIG.enabled,
    sidebarCost: typeof p.sidebarCost === 'boolean' ? p.sidebarCost : DEFAULT_CONFIG.sidebarCost,
    peakWindows,
    prices: prices.length > 0 ? prices : DEFAULT_CONFIG.prices,
    retentionDays: intIn(p.retentionDays, 3650, DEFAULT_CONFIG.retentionDays),
    refreshSeconds: intIn(p.refreshSeconds, 3600, DEFAULT_CONFIG.refreshSeconds),
    ui: uiPrefs(p.ui),
  }
}

/** JSON persistence for the plugin config (DSH_HOME/usage/config.json). */
export class ConfigStore {
  constructor(private readonly filePath: string) {}

  async load(): Promise<UsageStatsConfig> {
    let text = ''
    try {
      text = await readFile(this.filePath, 'utf8')
    } catch {
      return DEFAULT_CONFIG
    }
    try {
      return normalizeConfig(JSON.parse(text))
    } catch {
      return DEFAULT_CONFIG
    }
  }

  async save(config: UsageStatsConfig): Promise<boolean> {
    try {
      await mkdir(dirname(this.filePath), { recursive: true })
      await writeFile(this.filePath, JSON.stringify(config, null, 2) + '\n', 'utf8')
      return true
    } catch {
      return false
    }
  }
}
