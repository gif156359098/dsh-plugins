export interface TimelineEntry {
  seq: number
  time: number
  preview: string
}

/** 业务节点结构子集（user/steering 必有 content；防御式读取，避免依赖完整类型）。 */
export interface ConversationNodeLike {
  kind: string
  seq: number
  time?: number
  content?: readonly { kind?: string; text?: string }[]
}

export const PREVIEW_MAX = 80

/** 拼接文本块为预览：`\n` 分隔、折叠空白、截断 80 字符加省略号。 */
export function previewOf(
  content: readonly { kind?: string; text?: string }[] | undefined,
): string {
  const joined = (content ?? [])
    .filter((b) => b.kind === 'text' && typeof b.text === 'string')
    .map((b) => (b.text as string).trim())
    .filter((s) => s.length > 0)
    .join(' ')
  if (joined.length <= PREVIEW_MAX) return joined
  return joined.slice(0, PREVIEW_MAX) + '…'
}

/** 从快照节点提取时间线条目：只留 user/steering，按 seq 升序。 */
export function extractTimeline(nodes: readonly ConversationNodeLike[]): TimelineEntry[] {
  const out: TimelineEntry[] = []
  for (const n of nodes) {
    if (n.kind !== 'user' && n.kind !== 'steering') continue
    out.push({ seq: n.seq, time: n.time ?? n.seq, preview: previewOf(n.content) })
  }
  out.sort((a, b) => a.seq - b.seq)
  return out
}

/**
 * 当前阅读锚点：视口 [scrollTop, scrollTop+viewportHeight] 内 top 最大且
 * 未超出视口底部的条目；无命中返回 null。
 */
export function pickCurrentSeq(
  tops: readonly { seq: number; top: number }[],
  scrollTop: number,
  viewportHeight: number,
): number | null {
  const bottom = scrollTop + viewportHeight
  let current: number | null = null
  let best = -Infinity
  for (const t of tops) {
    if (t.top >= scrollTop && t.top < bottom && t.top > best) {
      best = t.top
      current = t.seq
    }
  }
  return current
}
