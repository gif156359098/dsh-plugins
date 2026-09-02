import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { dirname } from 'node:path'
import {
  canonicalDays,
  DEFAULT_PEAK_WINDOWS,
  DEFAULT_PRICES,
  parseDays,
  parsePeakWindows,
  type PriceRule,
} from './pricing'

export interface UiPrefs {
  metric: 'cost' | 'tokens'
  unit: 'km' | 'cn'
  chart: 'bar' | 'line'
}

export interface UsageStatsConfig {
  enabled: boolean
  sidebarCost: boolean
  peakWindows: string
  prices: PriceRule[]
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

/** 旧 v1 价格行（peak/off 双档，依赖全局高峰窗口）→ 判定。 */
function isLegacyPriceRow(r: Record<string, unknown>): boolean {
  const keys = ['peakHit', 'peakMiss', 'peakOut', 'offHit', 'offMiss', 'offOut'] as const
  return keys.every((k) => typeof r[k] === 'number')
}

/** 时段文本规范化：解析成功后重排为 \"s-e,s-e\"（排序去重窗口）。 */
function canonicalHours(text: string): string {
  if (text === '') return ''
  const windows = parsePeakWindows(text)
  if (windows === null) return text
  const sorted = [...windows].sort((a, b) => a[0] - b[0])
  return sorted.map(([s, e]) => s + '-' + e).join(',')
}

/**
 * 校验并归一化一个价格条目 → 展开的规则数组（v1 旧格式 → 2 条；
 * v2 新格式 → 1 条）；非法 → null。
 *
 * 旧格式迁移（加载时自动，语义与 v1 完全等价）：
 *   高峰规则 = weekday <全局窗口> 高峰价（最具体）
 *   闲时规则 = daily 全天 闲时价（兜底）
 * 因此周六/周日天然命中 daily 兜底 → 闲时价；工作日高峰窗口内命中
 * weekday+hours → 高峰价；工作日其他时间命中 daily → 闲时价。
 */
function priceRules(value: unknown, peakWindows: string): PriceRule[] | null {
  if (typeof value !== 'object' || value === null) return null
  const r = value as Record<string, unknown>
  if (typeof r.model !== 'string' || r.model.length === 0) return null

  if (isLegacyPriceRow(r)) {
    const peakHit = r.peakHit
    const peakMiss = r.peakMiss
    const peakOut = r.peakOut
    const offHit = r.offHit
    const offMiss = r.offMiss
    const offOut = r.offOut
    const nums = [peakHit, peakMiss, peakOut, offHit, offMiss, offOut]
    if (nums.some((n) => typeof n !== 'number' || !Number.isFinite(n) || n < 0)) return null
    return [
      {
        model: r.model,
        days: 'weekday',
        hours: peakWindows,
        hit: peakHit as number,
        miss: peakMiss as number,
        out: peakOut as number,
      },
      {
        model: r.model,
        days: 'daily',
        hours: '',
        hit: offHit as number,
        miss: offMiss as number,
        out: offOut as number,
      },
    ]
  }

  if (typeof r.days !== 'string' || typeof r.hours !== 'string') return null
  const dm = parseDays(r.days)
  if (dm === null) return null
  if (r.hours !== '' && parsePeakWindows(r.hours) === null) return null
  const nums = [r.hit, r.miss, r.out]
  if (nums.some((n) => typeof n !== 'number' || !Number.isFinite(n) || n < 0)) return null
  return [
    {
      model: r.model,
      days: canonicalDays(dm),
      hours: canonicalHours(r.hours),
      hit: r.hit as number,
      miss: r.miss as number,
      out: r.out as number,
    },
  ]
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
  // 峰值窗口先归一：旧价格行迁移需要把窗口写进 weekday 规则，故必须在
  // prices 展开之前确定最终窗口（无效 → 默认窗口）。
  const peakWindows =
    typeof p.peakWindows === 'string' && parsePeakWindows(p.peakWindows) !== null
      ? canonicalHours(p.peakWindows)
      : DEFAULT_CONFIG.peakWindows
  const prices = Array.isArray(p.prices)
    ? p.prices
        .flatMap((v) => priceRules(v, peakWindows) ?? [])
        .filter((r): r is PriceRule => r !== null)
    : []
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
