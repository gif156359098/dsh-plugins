/**
 * 价格规则纯逻辑（host 与浏览器端共用同一份实现）。
 *
 * 键语法：[provider/]model
 *   uino/gpt-5.6-terra  → 该供应商该模型
 *   uino/*              → 该供应商默认价
 *   gpt-5.6-terra       → 跨供应商兜底（无 provider 字段的旧配置即此级）
 *   *                   → 全局兜底
 * 首个斜杠之前是 provider，其余全部是 model（模型名自带斜杠不歧义）；
 * provider 与 model 均大小写敏感。
 *
 * 本文件不得 import 任何 node 内置模块或 React：client 打包会直接复用。
 */

export interface PriceRule {
  /** 供应商路由 key；空串 = 全部供应商。 */
  provider: string
  /** 模型 id；'*' = 该供应商全部模型。 */
  model: string
  /** 星期标记（daily/weekday/weekend/mon-fri/逗号组合）。 */
  days: string
  /** 时段（9-12,14-18）；空串 = 全天。 */
  hours: string
  hit: number
  miss: number
  out: number
}

export const ANY_MODEL = '*'

export type HourWindow = [start: number, end: number]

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

// 解析键：'uino/x' / 'x' / '*/x' / '*'；非法 → null。
export function parseKey(raw: string): { provider: string; model: string } | null {
  const text = raw.trim()
  if (text === '') return null
  const slash = text.indexOf('/')
  if (slash < 0) {
    if (/\s/.test(text)) return null
    return { provider: '', model: text }
  }
  const provider = text.slice(0, slash)
  const model = text.slice(slash + 1)
  if (model === '' || /\s/.test(model)) return null
  if (provider === ANY_MODEL) return { provider: '', model }
  if (provider === '' || /\s/.test(provider)) return null
  return { provider, model }
}

/** 规则键 → 显示与文本行使用的复合标识。 */
export function formatKey(k: { provider: string; model: string }): string {
  return k.provider === '' ? k.model : k.provider + '/' + k.model
}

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

/** 解析时段文本 '9-12,14-18'；空串或非法 → null。 */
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

/** 时段文本规范化：解析成功后重排为 's-e,s-e'；空串原样返回，非法原样返回。 */
export function canonicalHours(text: string): string {
  if (text === '') return ''
  const windows = parsePeakWindows(text)
  if (windows === null) return text
  const sorted = [...windows].sort((a, b) => a[0] - b[0])
  return sorted.map(([s, e]) => s + '-' + e).join(',')
}

export function isPeakHour(hour: number, windows: HourWindow[]): boolean {
  return windows.some(([start, end]) => hour >= start && hour < end)
}

/** 某时刻属于哪个星期（bitmask，bit0=周一...bit6=周日），本地时区解释。 */
export function dayMaskAt(time: number): number {
  const jsDay = new Date(time).getDay()
  return 1 << ((jsDay + 6) % 7)
}
