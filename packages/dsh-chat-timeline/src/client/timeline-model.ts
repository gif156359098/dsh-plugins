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
  content?: readonly { type?: string; kind?: string; text?: string }[]
}

export const PREVIEW_MAX = 80

/** 文本块判定：核心 ContentBlock 用 `type` 字段（{ type: 'text', text }），
    UI 分类层 AssistantBlock 用 `kind` 字段（{ kind: 'text', text }）——两个
    都兼容（防御式读取，避免依赖完整类型）。 */
function isTextBlock(b: { type?: string; kind?: string }): boolean {
  return b.type === 'text' || b.kind === 'text'
}

/** 拼接文本块为预览：`\n` 分隔、折叠空白、截断 80 字符加省略号。 */
export function previewOf(
  content: readonly { type?: string; kind?: string; text?: string }[] | undefined,
): string {
  const joined = (content ?? [])
    .filter((b) => isTextBlock(b) && typeof b.text === 'string')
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
 * 当前阅读锚点：centers 为用户消息行中心相对滚动容器可视区顶部的偏移
 * （px），取距视口 40% 线（官方 ScrollNav 同款视线）最近的行；无输入
 * 返回 null。
 */
export function pickCurrentSeq(
  centers: readonly { seq: number; center: number }[],
  viewportHeight: number,
): number | null {
  const line = viewportHeight * 0.4
  let current: number | null = null
  let bestDist = Infinity
  for (const c of centers) {
    const dist = Math.abs(c.center - line)
    if (dist < bestDist) {
      bestDist = dist
      current = c.seq
    }
  }
  return current
}
