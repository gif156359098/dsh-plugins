import type { PriceRule } from './shared/price-rules'

// host 侧继续从 './pricing' 取到全部价格规则纯逻辑（sync-prices.ts、aggregate.ts 等不改导入路径）
export * from './shared/price-rules'

export interface UsageRecord {
  time: number
  session: string
  provider: string
  model: string
  input: number
  cacheRead: number
  output: number
  reasoning: number
  cacheWrite: number
}

/** DeepSeek 官方峰谷价（2026-08-17 生效，¥/百万 tokens）；provider 留空 = 跨供应商兜底。
 * 周一~周五高峰时段（9-12、14-18）高峰价；其余时间（含周末、工作日非高峰）闲时价。 */
export const DEFAULT_PRICES: PriceRule[] = [
  {
    provider: '',
    model: 'deepseek-v4-flash',
    days: 'weekday',
    hours: '9-12,14-18',
    hit: 0.1,
    miss: 3.0,
    out: 9.0,
  },
  {
    provider: '',
    model: 'deepseek-v4-flash',
    days: 'daily',
    hours: '',
    hit: 0.05,
    miss: 1.5,
    out: 4.5,
  },
  {
    provider: '',
    model: 'deepseek-v4-pro',
    days: 'weekday',
    hours: '9-12,14-18',
    hit: 0.3,
    miss: 9.0,
    out: 27.0,
  },
  {
    provider: '',
    model: 'deepseek-v4-pro',
    days: 'daily',
    hours: '',
    hit: 0.15,
    miss: 4.5,
    out: 13.5,
  },
  {
    provider: '',
    model: 'deepseek-v4-flash-vision-exp',
    days: 'weekday',
    hours: '9-12,14-18',
    hit: 0.1,
    miss: 3.0,
    out: 9.0,
  },
  {
    provider: '',
    model: 'deepseek-v4-flash-vision-exp',
    days: 'daily',
    hours: '',
    hit: 0.05,
    miss: 1.5,
    out: 4.5,
  },
]

/** cacheWrite 按 0 计费（DeepSeek 不单独收缓存写入费）。
 * dsh-llm TokenUsage 官方语义：inputTokens 是纯未命中（uncached only），
 * 命中在 cacheReadTokens——因此未命中输入 = record.input 全额，不再扣减 cacheRead。 */
export function costOf(
  record: UsageRecord,
  price: { hit: number; miss: number; out: number },
): number {
  return (
    (record.input / 1e6) * price.miss +
    (record.cacheRead / 1e6) * price.hit +
    (record.output / 1e6) * price.out +
    (record.cacheWrite / 1e6) * 0
  )
}
