/**
 * 价格表 v2：每条规则 = 模型 + 适用时间（星期 × 时段）+ 单价。
 *
 * 与 v1（模型固定 peak/off 双档 + 全局高峰窗口）相比，v2 把时间适用性
 * 挂在每条规则上：第三方模型（glm/gpt 等全天同价）只需一条 `daily` 规则，
 * DeepSeek 官方峰谷用 `weekday 9-12,14-18` 高峰规则 + `daily` 兜底规则表达。
 *
 * 星期标记文本（days 字段）：
 *   daily    每天
 *   weekday  周一~周五（mon-fri）
 *   weekend  周六~周日（sat-sun）
 *   mon..sun 单天
 *   mon-fri / sat-sun 范围
 *   mon,tue,fri / mon-fri,sat 逗号组合（可混合单天与范围）
 *
 * 时段文本（hours 字段）：`9-12,14-18`（与全局高峰窗口同语法，半开区间），
 * 空串 = 全天。匹配语义：同模型多条规则同时命中时取「最具体」者，具体度 =
 * 星期限定（非 daily 全天）计 2 + 时段非空计 1，即
 *   限定星期+时段(3) > 限定星期全天(2) > daily+时段(1) > daily 全天(0)。
 * 所有规则都不命中 → 该记录按未配置价格处理（0 计费并计入 unPricedModels）。
 */

export interface PriceRule {
  model: string
  /** 星期标记（规范化文本，见模块注释）。 */
  days: string
  /** 当天时段（`9-12,14-18`）；空串 = 全天。 */
  hours: string
  hit: number
  miss: number
  out: number
}

/** bit0=周一 ... bit6=周日。 */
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

/** 解析星期标记文本 → bitmask（bit0=周一...bit6=周日）；非法 → null。 */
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
    // 范围 a-b：两个均合法且 a 在 b 前（允许相等 = 单天）。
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

/** bitmask → 规范化星期文本（daily/weekday/weekend/区间/逗号组合）。 */
export function canonicalDays(mask: number): string {
  if (mask === 0) return 'daily'
  if (mask === ALL_DAYS_MASK) return 'daily'
  if (mask === 0b0011111) return 'weekday' // mon-fri
  if (mask === 0b1110000) return 'weekend' // sat-sun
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

/** 某时刻属于哪些星期（bitmask，bit0=周一...bit6=周日），本地时区解释。 */
export function dayMaskAt(time: number): number {
  // Date.getDay(): 0=周日...6=周六 → 移到 bit0=周一 的位序。
  const jsDay = new Date(time).getDay()
  return 1 << ((jsDay + 6) % 7)
}

/** 规则具体度：星期限定（2）+ 时段非空（1）。 */
function specificity(p: PriceRule, daysMask: number): number {
  return (daysMask === ALL_DAYS_MASK ? 0 : 2) + (p.hours !== '' ? 1 : 0)
}

/**
 * 按时间匹配模型的最具体价格规则；无命中 → undefined（未配置价格）。
 * 同具体度多条规则时取数组顺序中第一条（确定性）。
 */
export function matchPriceAt(
  model: string,
  time: number,
  prices: readonly PriceRule[],
): PriceRule | undefined {
  const dayMask = dayMaskAt(time)
  const hour = new Date(time).getHours()
  let best: PriceRule | undefined
  let bestSpec = -1
  for (const p of prices) {
    if (p.model !== model) continue
    const dm = parseDays(p.days)
    if (dm === null || (dm & dayMask) === 0) continue
    if (p.hours !== '') {
      const windows = parsePeakWindows(p.hours)
      if (windows === null || !isPeakHour(hour, windows)) continue
    }
    const spec = specificity(p, dm)
    if (spec > bestSpec) {
      best = p
      bestSpec = spec
    }
  }
  return best
}

/** DeepSeek 官方峰谷价（2026-08-17 生效，¥/百万 tokens）作为默认价格表：
 * 周一~周五高峰时段（9-12、14-18）高峰价；其余时间（含周末、工作日非高峰）闲时价。 */
export const DEFAULT_PRICES: PriceRule[] = [
  {
    model: 'deepseek-v4-flash',
    days: 'weekday',
    hours: '9-12,14-18',
    hit: 0.1,
    miss: 3.0,
    out: 9.0,
  },
  {
    model: 'deepseek-v4-flash',
    days: 'daily',
    hours: '',
    hit: 0.05,
    miss: 1.5,
    out: 4.5,
  },
  {
    model: 'deepseek-v4-pro',
    days: 'weekday',
    hours: '9-12,14-18',
    hit: 0.3,
    miss: 9.0,
    out: 27.0,
  },
  {
    model: 'deepseek-v4-pro',
    days: 'daily',
    hours: '',
    hit: 0.15,
    miss: 4.5,
    out: 13.5,
  },
  {
    // 与 deepseek-v4-flash 同价（官方价格表第三列，图片按 token 一并计费）
    model: 'deepseek-v4-flash-vision-exp',
    days: 'weekday',
    hours: '9-12,14-18',
    hit: 0.1,
    miss: 3.0,
    out: 9.0,
  },
  {
    model: 'deepseek-v4-flash-vision-exp',
    days: 'daily',
    hours: '',
    hit: 0.05,
    miss: 1.5,
    out: 4.5,
  },
]

/**
 * 工作日高峰窗口（北京时间 9-12、14-18），本地时区解释；
 * 2026-08-23 起周六、周日全天按闲时价（见 isPeakTime）。
 * v2 之后该窗口仅用于①旧价格格式迁移（展开为 weekday+hours 规则）；
 * ②costPeak/costOff 的「高峰/闲时」分类与 24h 图高亮（与规则单价解耦）。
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
 * v2 起仅用于「高峰/闲时」分类，价格单价由规则匹配决定。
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
