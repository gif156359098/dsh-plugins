/**
 * quick-phrases 的自管数据结构与规范化。
 *
 * 数据面分两层：
 * - 设置项（默认动作/提炼开关/阈值/上限）走官方 schemastery Config + ctx.settings；
 * - 短语列表与提炼计数走 $DSH_HOME/plugins/dsh-quick-phrases/config.json（本文件）。
 *
 * 隐私约束（spec quick-phrase-mining）：counts 只保存 text/count/lastAt，
 * 绝不保存会话 id、消息 id 或完整消息。
 */

export type PhraseAction = 'insert' | 'send'

export interface Phrase {
  id: string
  text: string
  /** 单条覆盖全局默认动作；缺省时跟随设置。 */
  action?: PhraseAction
  order: number
  createdAt: number
  updatedAt: number
}

export interface MiningCount {
  count: number
  lastAt: number
}

export interface MiningData {
  /** 键为规范化后的短语文本。 */
  counts: Record<string, MiningCount>
  /** 用户主动忽略的候选文本。 */
  ignored: string[]
}

export interface QuickPhrasesData {
  version: 1
  phrases: Phrase[]
  mining: MiningData
}

export interface MineCandidate {
  text: string
  count: number
  lastAt: number
}

export interface MiningLimits {
  miningEnabled: boolean
  maxPhraseLength: number
  minOccurrences: number
  miningLimit: number
}

export const DEFAULT_DATA: QuickPhrasesData = {
  version: 1,
  phrases: [],
  mining: { counts: {}, ignored: [] },
}

export const MAX_PHRASE_TEXT = 200
/** 提炼计数表上限：超出按 lastAt 最旧淘汰，防配置文件无限增长。 */
export const MAX_MINING_COUNTS = 2000
const MAX_PHRASES = 500

function asRecord(value: unknown): Record<string, unknown> {
  return typeof value === 'object' && value !== null ? (value as Record<string, unknown>) : {}
}

function textOf(value: unknown, max = MAX_PHRASE_TEXT): string | undefined {
  if (typeof value !== 'string') return undefined
  const text = value.trim()
  if (text === '' || text.length > max) return undefined
  return text
}

function finiteInt(value: unknown, fallback: number): number {
  return typeof value === 'number' && Number.isInteger(value) && Number.isFinite(value)
    ? value
    : fallback
}

function actionOf(value: unknown): PhraseAction | undefined {
  return value === 'insert' || value === 'send' ? value : undefined
}

/** 规范化短语数组：丢弃非法条目、补齐 id/order/时间戳、按 order 重排。 */
export function normalizePhrases(value: unknown): Phrase[] {
  if (!Array.isArray(value)) return []
  const now = Date.now()
  const seen = new Set<string>()
  const out: Phrase[] = []
  for (const raw of value.slice(0, MAX_PHRASES)) {
    const item = asRecord(raw)
    const text = textOf(item.text, MAX_PHRASE_TEXT)
    if (text === undefined) continue
    // 同一文本只保留首条，避免管理端重复提交制造两份。
    if (seen.has(text)) continue
    seen.add(text)
    const id =
      typeof item.id === 'string' && item.id.trim() !== ''
        ? item.id.trim()
        : `p_${now.toString(36)}_${out.length}`
    out.push({
      id,
      text,
      ...(actionOf(item.action) !== undefined ? { action: actionOf(item.action) } : {}),
      order: out.length,
      createdAt: finiteInt(item.createdAt, now),
      updatedAt: finiteInt(item.updatedAt, now),
    })
  }
  return out
}

/** 规范化提炼数据：计数只保留正整数与时间戳，ignored 去重。 */
export function normalizeMining(value: unknown): MiningData {
  const raw = asRecord(value)
  const countsRaw = asRecord(raw.counts)
  const counts: Record<string, MiningCount> = {}
  for (const [key, entry] of Object.entries(countsRaw)) {
    const text = textOf(key, 4000)
    if (text === undefined) continue
    const item = asRecord(entry)
    const count = finiteInt(item.count, 0)
    if (count < 1) continue
    counts[text] = { count, lastAt: finiteInt(item.lastAt, 0) }
  }
  evictCounts(counts)
  const ignored: string[] = []
  if (Array.isArray(raw.ignored)) {
    for (const entry of raw.ignored) {
      const text = textOf(entry, 4000)
      if (text !== undefined && !ignored.includes(text)) ignored.push(text)
    }
  }
  return { counts, ignored }
}

/** 计数表按 lastAt 升序淘汰到上限内（原地修改）。 */
export function evictCounts(counts: Record<string, MiningCount>): void {
  const keys = Object.keys(counts)
  if (keys.length <= MAX_MINING_COUNTS) return
  keys
    .sort((a, b) => (counts[a]?.lastAt ?? 0) - (counts[b]?.lastAt ?? 0))
    .slice(0, keys.length - MAX_MINING_COUNTS)
    .forEach((key) => {
      delete counts[key]
    })
}

/** 记录一条成功提交的用户短句；trim 后为空或超长则忽略（原地修改）。 */
export function recordMining(
  data: QuickPhrasesData,
  rawText: string,
  maxPhraseLength: number,
): boolean {
  const text = rawText.trim()
  if (text === '' || text.length > maxPhraseLength) return false
  const prev = data.mining.counts[text]
  data.mining.counts[text] = { count: (prev?.count ?? 0) + 1, lastAt: Date.now() }
  evictCounts(data.mining.counts)
  return true
}

export function normalizeData(value: unknown): QuickPhrasesData {
  const raw = asRecord(value)
  return {
    version: 1,
    phrases: normalizePhrases(raw.phrases),
    mining: normalizeMining(raw.mining),
  }
}

/**
 * 提炼候选：出现次数达到阈值、长度不超过上限、尚未是手工短语、未被忽略；
 * 次数降序、同次数 lastAt 降序，最后按设置上限截断。
 */
export function candidatesOf(data: QuickPhrasesData, limits: MiningLimits): MineCandidate[] {
  if (!limits.miningEnabled) return []
  const existing = new Set(data.phrases.map((p) => p.text))
  const ignored = new Set(data.mining.ignored)
  const out: MineCandidate[] = []
  for (const [text, entry] of Object.entries(data.mining.counts)) {
    if (entry.count < limits.minOccurrences) continue
    if (text.length > limits.maxPhraseLength) continue
    if (existing.has(text) || ignored.has(text)) continue
    out.push({ text, count: entry.count, lastAt: entry.lastAt })
  }
  out.sort((a, b) => b.count - a.count || b.lastAt - a.lastAt || a.text.localeCompare(b.text))
  return out.slice(0, Math.max(0, limits.miningLimit))
}
