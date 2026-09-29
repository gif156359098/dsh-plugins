// 索引数据模型与版本号。修改抽取语义（继承前缀过滤 / usage 过滤 / 模型归属）
// 必须同时 +EXTRACTOR_VERSION，启动时不匹配即全量重建（spec §5.2）。
export const INDEX_SCHEMA_VERSION = 1
export const EXTRACTOR_VERSION = 1

export interface UsageRow {
  time: number
  provider: string
  model: string
  input: number
  cacheRead: number
  cacheWrite: number
  output: number
  reasoning: number
}

export interface AggBucket {
  day: string
  hour: number
  provider: string
  model: string
  input: number
  cacheRead: number
  cacheWrite: number
  output: number
  reasoning: number
  count: number
}

export interface SessionMeta {
  cwd?: string
  createdAt: number
  depth: number
  isSubagent: boolean
  parentSession?: string
  preset?: string
  title?: string
}

export type SessionStatus = 'indexed' | 'dirty' | 'failed'
export type FailReason = 'unsupported' | 'corrupt' | 'missing'

export interface SessionEntry {
  id: string
  fingerprint: string
  sizeBytes: number
  /** 变更令牌（spec §7.1）：(ino, size, mtimeMs) + header 指纹。未变即整会话跳过。 */
  token?: string
  /** 会话文件的格式代际（0/2/3/4）。官方抽样校验靠它优先抽非 v0（v0 官方多半读不了）。 */
  generation?: number
  captureEpoch: number
  status: SessionStatus
  failReason?: FailReason
  meta: SessionMeta
  agg: AggBucket[]
  detail?: { offset: number; length: number }
  inheritedRows: number
  warnings: number
}

export interface Manifest {
  schemaVersion: number
  extractorVersion: number
  backendEpoch: string
  captureEpoch: number
  entries: SessionEntry[]
}

export interface HeaderLike {
  id?: string
  createdAt?: number
  cwd?: string
  parentSession?: string
  isSeeded?: boolean
  delegationDepth?: number
  origin?: string
}

export interface UsageLike {
  inputTokens?: unknown
  cacheReadTokens?: unknown
  cacheWriteTokens?: unknown
  outputTokens?: unknown
  reasoningTokens?: unknown
  totalTokens?: unknown
}

/** 严格非负有限数，其余一律 0（Review Focus #3：非数字不得污染聚合，也不得抛）。 */
export function numOrZero(v: unknown): number {
  return typeof v === 'number' && Number.isFinite(v) && v >= 0 ? v : 0
}

/** 本插件 token 口径：含 cacheWrite、不含 reasoning（spec §6 规则 6）。
 * 参数刻意放宽到四个计数字段：UsageRow 与 AggBucket 都能直接传（后者没有 time）。 */
export function rowTokens(
  r: Pick<UsageRow, 'input' | 'cacheRead' | 'cacheWrite' | 'output'>,
): number {
  return r.input + r.cacheRead + r.cacheWrite + r.output
}

/** 官方 totalTokens 口径：input + cacheRead + output，仅用于交叉校验（spec §6 规则 5）。 */
export function usageTotalTokens(u: UsageLike): number {
  return numOrZero(u.inputTokens) + numOrZero(u.cacheReadTokens) + numOrZero(u.outputTokens)
}

/**
 * incarnation 指纹：识别「同一 session id 的不同化身」（目录删除后 id 复用）。
 * 参与字段见 spec §5.2；缺失字段用空串占位，避免出现字面量 "undefined"。
 */
export function headerFingerprint(h: HeaderLike): string {
  return [
    h.id ?? '',
    String(h.createdAt ?? ''),
    h.cwd ?? '',
    h.parentSession ?? '',
    String(h.isSeeded ?? ''),
    String(h.delegationDepth ?? ''),
    h.origin ?? '',
  ].join('|')
}
