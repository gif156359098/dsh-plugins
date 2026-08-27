// src/client/fast-reject.ts
export interface CjkProseRule {
  enabled: boolean
  minLength: number
  dotExempt: boolean
  slashExempt: boolean
}

export interface InvalidCharRule {
  enabled: boolean
}

export interface FastRejectConfig {
  cjkProse: CjkProseRule
  invalidChar: InvalidCharRule
  /** 与 host Config schema 一致为对象形态 { enabled: boolean }。 */
  indexFastMiss: InvalidCharRule
  /** R3：含 / 的 query 首段非工作区路径前缀时拒绝。 */
  segmentFastMiss: InvalidCharRule
  /** 空 query（刚敲下 @）的候选行为：require-input 不展示，show-all 展示全部。 */
  emptyQuery: 'require-input' | 'show-all'
}

/** 内置预设：用户未配置/旧配置缺字段时回落（与 host Config schema 默认值保持一致）。 */
export const FAST_REJECT_PRESET: FastRejectConfig = {
  cjkProse: { enabled: true, minLength: 12, dotExempt: true, slashExempt: true },
  invalidChar: { enabled: true },
  indexFastMiss: { enabled: true },
  segmentFastMiss: { enabled: true },
  emptyQuery: 'require-input',
}

/** Windows 文件名非法字符（/ 与 \ 是路径分隔符，不在此列）。 */
const INVALID_CHARS = /[<>:"|?*]/
/** 汉字（CJK 统一表意文字）。 */
const CJK_RE = /\p{Script=Han}/u

/** R1：自然语言长句判定（含 CJK、总长 ≥ minLength、按豁免项放行）。 */
export function rejectProse(query: string, rule: CjkProseRule): boolean {
  if (!rule.enabled) return false
  if (query.length < rule.minLength) return false
  if (!CJK_RE.test(query)) return false
  if (rule.dotExempt && query.includes('.')) return false
  if (rule.slashExempt && (query.includes('/') || query.includes('\\'))) return false
  return true
}

/** R2：Windows 非法路径字符判定。 */
export function rejectInvalidChar(query: string, enabled: boolean): boolean {
  return enabled && INVALID_CHARS.test(query)
}

/** 第 0 层总入口：R0 空 query 恒放行；R1 或 R2 命中 → 快速拒绝。 */
export function shouldFastReject(query: string, config: FastRejectConfig): boolean {
  if (query === '') return false
  return rejectProse(query, config.cjkProse) || rejectInvalidChar(query, config.invalidChar.enabled)
}

/** 配置归一化：缺字段/旧配置（fastReject 整体缺失或部分缺失）回落到预设。 */
export function normalizeFastReject(raw: unknown): FastRejectConfig {
  const value = (raw ?? {}) as {
    cjkProse?: Partial<CjkProseRule>
    invalidChar?: Partial<InvalidCharRule>
    indexFastMiss?: Partial<InvalidCharRule>
    segmentFastMiss?: Partial<InvalidCharRule>
    emptyQuery?: 'require-input' | 'show-all'
  }
  const c = value.cjkProse ?? {}
  const ic = value.invalidChar ?? {}
  const im = value.indexFastMiss ?? {}
  const sm = value.segmentFastMiss ?? {}
  return {
    cjkProse: {
      enabled: c.enabled ?? FAST_REJECT_PRESET.cjkProse.enabled,
      minLength: c.minLength ?? FAST_REJECT_PRESET.cjkProse.minLength,
      dotExempt: c.dotExempt ?? FAST_REJECT_PRESET.cjkProse.dotExempt,
      slashExempt: c.slashExempt ?? FAST_REJECT_PRESET.cjkProse.slashExempt,
    },
    invalidChar: {
      enabled: ic.enabled ?? FAST_REJECT_PRESET.invalidChar.enabled,
    },
    indexFastMiss: {
      enabled: im.enabled ?? FAST_REJECT_PRESET.indexFastMiss.enabled,
    },
    segmentFastMiss: {
      enabled: sm.enabled ?? FAST_REJECT_PRESET.segmentFastMiss.enabled,
    },
    emptyQuery: value.emptyQuery === 'show-all' ? 'show-all' : FAST_REJECT_PRESET.emptyQuery,
  }
}
