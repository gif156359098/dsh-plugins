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

export type MatchTier = 1 | 2 | 3 | 4

export interface PriceMatch {
  rule: PriceRule
  tier: MatchTier
}

/** 规则对该 (provider, model) 的命中级别；不适用 → null。 */
function tierOf(rule: PriceRule, provider: string, model: string): MatchTier | null {
  if (rule.provider === provider && rule.model === model) return 1
  if (rule.provider === provider && rule.model === ANY_MODEL) return 2
  if (rule.provider === '' && rule.model === model) return 3
  if (rule.provider === '' && rule.model === ANY_MODEL) return 4
  return null
}

/** 时间具体度：星期限定（2）+ 时段非空（1）。 */
function specificity(daysMask: number, hours: string): number {
  return (daysMask === ALL_DAYS_MASK ? 0 : 2) + (hours !== '' ? 1 : 0)
}

/**
 * 按时间匹配最合适的规则：先比级别（1 最优），同级别再比时间具体度，
 * 同级同具体度取数组靠前者。无命中 → undefined（未配置价格）。
 */
export function matchPriceAt(
  provider: string,
  model: string,
  time: number,
  prices: readonly PriceRule[],
): PriceMatch | undefined {
  const dayMask = dayMaskAt(time)
  const hour = new Date(time).getHours()
  let best: PriceMatch | undefined
  let bestSpec = -1
  for (const rule of prices) {
    const tier = tierOf(rule, provider, model)
    if (tier === null) continue
    if (best !== undefined && tier > best.tier) continue
    const dm = parseDays(rule.days)
    if (dm === null || (dm & dayMask) === 0) continue
    if (rule.hours !== '') {
      const windows = parsePeakWindows(rule.hours)
      if (windows === null || !isPeakHour(hour, windows)) continue
    }
    const spec = specificity(dm, rule.hours)
    if (best === undefined || tier < best.tier || spec > bestSpec) {
      best = { rule, tier }
      bestSpec = spec
    }
  }
  return best
}

/** 配置校验：未知/非法 → null；缺 provider → ''；days/hours 规范化。 */
export function normalizeRule(value: unknown): PriceRule | null {
  if (typeof value !== 'object' || value === null) return null
  const r = value as Record<string, unknown>
  if (typeof r.model !== 'string') return null
  const rawProvider = typeof r.provider === 'string' ? r.provider.trim() : ''
  if (rawProvider !== '' && (rawProvider.includes('/') || /\s/.test(rawProvider))) return null
  const rawModel = r.model.trim()
  if (rawModel === '' || /\s/.test(rawModel)) return null
  const key = rawProvider === '' ? parseKey(rawModel) : { provider: rawProvider, model: rawModel }
  if (key === null) return null
  if (typeof r.days !== 'string' || typeof r.hours !== 'string') return null
  const dm = parseDays(r.days)
  if (dm === null) return null
  if (r.hours !== '' && parsePeakWindows(r.hours) === null) return null
  const nums = [r.hit, r.miss, r.out]
  if (nums.some((n) => typeof n !== 'number' || !Number.isFinite(n) || n < 0)) return null
  return {
    provider: key.provider,
    model: key.model,
    days: canonicalDays(dm),
    hours: canonicalHours(r.hours),
    hit: r.hit as number,
    miss: r.miss as number,
    out: r.out as number,
  }
}

export interface LineError {
  line: number
  text: string
}

/**
 * 单行文本 → 规则：`[provider/]model [DAYS] [HOURS] HIT MISS OUT`。
 * 中段 token 消歧：0 个 → daily 全天；1 个 → 先按星期解析，失败再按时段；2 个 → 星期 + 时段。
 */
export function parsePriceLine(line: string): PriceRule | null {
  const parts = line.trim().split(/\s+/)
  if (parts.length < 4) return null
  const key = parseKey(parts[0])
  // 单字符模型名非法（沿用既有文本契约）；'*' 是通配哨兵（provider/* 与全局兜底），放行。
  if (key === null || (key.model.length < 2 && key.model !== ANY_MODEL)) return null
  const mid = parts.slice(1, -3)
  if (mid.length > 2) return null
  let days = 'daily'
  let hours = ''
  if (mid.length === 1) {
    const dm = parseDays(mid[0])
    if (dm !== null) days = canonicalDays(dm)
    else if (parsePeakWindows(mid[0]) !== null) hours = canonicalHours(mid[0])
    else return null
  } else if (mid.length === 2) {
    const dm = parseDays(mid[0])
    if (dm === null || parsePeakWindows(mid[1]) === null) return null
    days = canonicalDays(dm)
    hours = canonicalHours(mid[1])
  }
  const nums = parts.slice(-3).map(Number)
  if (nums.some((n) => !Number.isFinite(n) || n < 0)) return null
  return {
    provider: key.provider,
    model: key.model,
    days,
    hours,
    hit: nums[0],
    miss: nums[1],
    out: nums[2],
  }
}

/** 逐行解析并记录非法行（1-based 行号）。 */
export function parsePriceLinesDetailed(text: string): { rules: PriceRule[]; errors: LineError[] } {
  const rules: PriceRule[] = []
  const errors: LineError[] = []
  const lines = text.split(/\r?\n/)
  for (let i = 0; i < lines.length; i++) {
    const rawLine = lines[i].trim()
    if (rawLine === '') continue
    const rule = parsePriceLine(rawLine)
    if (rule === null) errors.push({ line: i + 1, text: rawLine })
    else rules.push(rule)
  }
  // 契约：errors 非空时 rules 必为空数组（调用方读同一对象即可）。
  return errors.length > 0 ? { rules: [], errors } : { rules, errors }
}

/** 全量解析：任一行非法 → null（保持既有调用点语义）。 */
export function parsePriceLines(text: string): PriceRule[] | null {
  const { rules, errors } = parsePriceLinesDetailed(text)
  return errors.length > 0 ? null : rules
}

/** 规则数组 → 文本（每行一条；空时段省略）。 */
export function serializePriceLines(rules: readonly PriceRule[]): string {
  return rules
    .map((p) => {
      const head = [formatKey(p), p.days]
      const tail = [p.hit, p.miss, p.out]
      return [...head, ...(p.hours !== '' ? [p.hours] : []), ...tail].join(' ')
    })
    .join('\n')
}
