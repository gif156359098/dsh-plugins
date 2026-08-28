export interface PriceRow {
  model: string
  peakHit: number
  peakMiss: number
  peakOut: number
  offHit: number
  offMiss: number
  offOut: number
}

/** DeepSeek 官方峰谷价（2026-08-17 生效，¥/百万 tokens）作为默认价格表。 */
export const DEFAULT_PRICES: PriceRow[] = [
  {
    model: 'deepseek-v4-flash',
    peakHit: 0.1,
    peakMiss: 3.0,
    peakOut: 9.0,
    offHit: 0.05,
    offMiss: 1.5,
    offOut: 4.5,
  },
  {
    model: 'deepseek-v4-pro',
    peakHit: 0.3,
    peakMiss: 9.0,
    peakOut: 27.0,
    offHit: 0.15,
    offMiss: 4.5,
    offOut: 13.5,
  },
  {
    // 与 deepseek-v4-flash 同价（官方价格表第三列，图片按 token 一并计费）
    model: 'deepseek-v4-flash-vision-exp',
    peakHit: 0.1,
    peakMiss: 3.0,
    peakOut: 9.0,
    offHit: 0.05,
    offMiss: 1.5,
    offOut: 4.5,
  },
]

/**
 * 官方工作日高峰窗口（北京时间 9-12、14-18），本地时区解释；
 * 2026-08-23 起周六、周日全天按闲时价（见 isPeakTime）。
 */
export const DEFAULT_PEAK_WINDOWS = '9-12,14-18'

export type HourWindow = [start: number, end: number]

/**
 * Parse "9-12,14-18" into hour windows. Half-open [start, end); end may be 24.
 * Returns null on any malformed part.
 */
export function parsePeakWindows(text: string): HourWindow[] | null {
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
    if (start < 0 || start > 23 || end < 1 || end > 24) return null
    if (start >= end) return null
    out.push([start, end])
  }
  return out
}

export function isPeakHour(hour: number, windows: HourWindow[]): boolean {
  return windows.some(([start, end]) => hour >= start && hour < end)
}

/**
 * 官方峰谷判断（2026-08-23 起）：周六（6）、周日（0）全天按闲时价，
 * 工作日按 windows 判断；本地时区解释（与高峰窗口一致）。
 */
export function isPeakTime(time: number, windows: HourWindow[]): boolean {
  const day = new Date(time).getDay()
  if (day === 0 || day === 6) return false
  return isPeakHour(new Date(time).getHours(), windows)
}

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

/** cacheWrite 按 0 计费（DeepSeek 不单独收缓存写入费）。
 * dsh-llm TokenUsage 官方语义：inputTokens 是纯未命中（uncached only），
 * 命中在 cacheReadTokens——因此未命中输入 = record.input 全额，不再扣减 cacheRead。 */
export function costOf(
  record: UsageRecord,
  price: { hit: number; miss: number; out: number },
): number {
  const missInput = record.input
  return (
    (missInput / 1e6) * price.miss +
    (record.cacheRead / 1e6) * price.hit +
    (record.output / 1e6) * price.out +
    (record.cacheWrite / 1e6) * 0
  )
}
