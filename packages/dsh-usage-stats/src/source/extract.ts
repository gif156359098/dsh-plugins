// 会话事件流 → { meta, rows, agg }。纯函数：不 import 官方包、不碰文件系统。
// 硬规则见 spec §6；改动其中任何一条都必须 +EXTRACTOR_VERSION（model.ts）。
import {
  numOrZero,
  usageTotalTokens,
  type AggBucket,
  type HeaderLike,
  type SessionMeta,
  type UsageRow,
} from '../model'

export interface EventDataLike {
  usage?: Record<string, unknown>
  message?: {
    source?: { kind?: string; provider?: string; model?: string }
  }
  /** 仅 session/end-seed 携带：标记继承前缀切点（spec §6 规则 3）。 */
  inherited?: unknown
}

export interface EventLike {
  seq?: number
  time: number
  type: string
  data?: EventDataLike
}

export interface ExtractInput {
  sessionId: string
  header: HeaderLike
  inheritedEventCount: number
  events: readonly EventLike[]
}

export interface ExtractResult {
  meta: SessionMeta
  rows: UsageRow[]
  agg: AggBucket[]
  inheritedRows: number
  warnings: number
  /** 仅在「本应可读却违反不变量」时置位（缺 source / 非 model source），见 spec §6 规则 2。 */
  failReason?: 'corrupt'
}

/** 聚合键分隔符：用 NUL 避免 provider/model 里可能出现的可见字符造成碰撞。 */
const SEP = '\u0000'

function pad2(n: number): string {
  return String(n).padStart(2, '0')
}

/** 本地日键，与既有 aggregate.ts 的当地日键同口径（宿主本地时区，spec §9）。 */
export function localDayKey(time: number): string {
  const d = new Date(time)
  return d.getFullYear() + '-' + pad2(d.getMonth() + 1) + '-' + pad2(d.getDate())
}

export function localHour(time: number): number {
  return new Date(time).getHours()
}

export function extract(input: ExtractInput): ExtractResult {
  const { header, inheritedEventCount } = input
  const meta: SessionMeta = {
    createdAt: typeof header.createdAt === 'number' ? header.createdAt : 0,
    depth: typeof header.delegationDepth === 'number' ? header.delegationDepth : 0,
    isSubagent: (header.delegationDepth ?? 0) > 0 || header.origin === 'subagent',
  }
  if (header.cwd !== undefined) meta.cwd = header.cwd
  if (header.parentSession !== undefined) meta.parentSession = header.parentSession

  const rows: UsageRow[] = []
  const byKey = new Map<string, AggBucket>()
  let inheritedRows = 0
  let warnings = 0
  let corrupt = false

  for (const ev of input.events) {
    if (ev.type !== 'assistant/message') continue // 规则 1
    const usage = ev.data?.usage
    if (usage === undefined) continue // 规则 4
    if ((ev.seq ?? 0) < inheritedEventCount) {
      inheritedRows += 1
      continue // 规则 3：继承前缀不计入任何 totals
    }
    const source = ev.data?.message?.source
    if (source?.kind !== 'model' || !source.provider || !source.model) {
      // 规则 2 的硬约束：不得回落 session 级 model，也不得写空 model
      corrupt = true
      continue
    }
    const row: UsageRow = {
      time: typeof ev.time === 'number' && Number.isFinite(ev.time) ? ev.time : 0,
      provider: source.provider,
      model: source.model,
      input: numOrZero(usage.inputTokens),
      cacheRead: numOrZero(usage.cacheReadTokens),
      cacheWrite: numOrZero(usage.cacheWriteTokens),
      output: numOrZero(usage.outputTokens),
      reasoning: numOrZero(usage.reasoningTokens),
    }
    rows.push(row)

    // 规则 5：官方 totalTokens 口径与本插件不同，只作交叉校验、绝不参与累加
    if (
      usage.totalTokens !== undefined &&
      numOrZero(usage.totalTokens) !== usageTotalTokens(usage)
    ) {
      warnings += 1
    }

    const day = localDayKey(row.time)
    const hour = localHour(row.time)
    const key = day + SEP + hour + SEP + row.provider + SEP + row.model
    let b = byKey.get(key)
    if (b === undefined) {
      b = {
        day,
        hour,
        provider: row.provider,
        model: row.model,
        input: 0,
        cacheRead: 0,
        cacheWrite: 0,
        output: 0,
        reasoning: 0,
        count: 0,
      }
      byKey.set(key, b)
    }
    b.input += row.input
    b.cacheRead += row.cacheRead
    b.cacheWrite += row.cacheWrite
    b.output += row.output
    b.reasoning += row.reasoning
    b.count += 1
  }

  const result: ExtractResult = {
    meta,
    rows,
    agg: [...byKey.values()],
    inheritedRows,
    warnings,
  }
  if (corrupt) result.failReason = 'corrupt'
  return result
}
