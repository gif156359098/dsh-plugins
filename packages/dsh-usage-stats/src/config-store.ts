import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { dirname } from 'node:path'
import { DEFAULT_PRICES, normalizeRule, type PriceRule } from './pricing'

export interface UiPrefs {
  metric: 'cost' | 'tokens'
  unit: 'km' | 'cn'
  chart: 'bar' | 'line'
  priceView: 'lines' | 'table'
}

export type SidebarMetric = 'cost' | 'tokens' | 'off'

export interface UsageStatsConfig {
  /** 是否索引新数据；已有索引照常显示（spec §14）。 */
  enabled: boolean
  sidebarMetric: SidebarMetric
  prices: PriceRule[]
  /** 只过滤显示，绝不删除源数据（spec §14）。0 = 全部。 */
  retentionDays: number
  refreshSeconds: number
  ui: UiPrefs
}

export const DEFAULT_CONFIG: UsageStatsConfig = {
  enabled: true,
  sidebarMetric: 'tokens',
  prices: DEFAULT_PRICES,
  retentionDays: 0,
  refreshSeconds: 15,
  ui: { metric: 'cost', unit: 'km', chart: 'bar', priceView: 'lines' },
}

function intIn(value: unknown, max: number, fallback: number): number {
  return typeof value === 'number' && Number.isInteger(value) && value >= 0 && value <= max
    ? value
    : fallback
}

/** 逐条校验价格规则；非法条目丢弃（保持既有语义）。 */
function priceRules(value: unknown): PriceRule[] {
  if (!Array.isArray(value)) return []
  const out: PriceRule[] = []
  for (const item of value) {
    const rule = normalizeRule(item)
    if (rule !== null) out.push(rule)
  }
  return out
}

/** 旧字段 sidebarCost 只读一次即丢弃；统一落 tokens（用户本轮明确的口径，spec §14）。 */
function sidebarMetricOf(p: Record<string, unknown>): SidebarMetric {
  if (p.sidebarMetric === 'cost' || p.sidebarMetric === 'tokens' || p.sidebarMetric === 'off') {
    return p.sidebarMetric
  }
  if (typeof p.sidebarCost === 'boolean') return 'tokens'
  return DEFAULT_CONFIG.sidebarMetric
}

function uiPrefs(value: unknown): UiPrefs {
  const p = (typeof value === 'object' && value !== null ? value : {}) as Record<string, unknown>
  return {
    metric: p.metric === 'tokens' ? 'tokens' : 'cost',
    unit: p.unit === 'cn' ? 'cn' : 'km',
    chart: p.chart === 'line' ? 'line' : 'bar',
    priceView: p.priceView === 'table' ? 'table' : 'lines',
  }
}

/** Coerce arbitrary (possibly hand-edited) input into a valid config. */
export function normalizeConfig(partial: unknown): UsageStatsConfig {
  const p = (typeof partial === 'object' && partial !== null ? partial : {}) as Record<
    string,
    unknown
  >
  const prices = priceRules(p.prices)
  return {
    enabled: typeof p.enabled === 'boolean' ? p.enabled : DEFAULT_CONFIG.enabled,
    sidebarMetric: sidebarMetricOf(p),
    // 校验后一条规则都不剩（缺失或全部非法）→ 回退默认价格表（空价格表兜底）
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
