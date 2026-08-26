import { z } from 'zod'
import type { SessionEvent } from '@deepseek-ai/dsh-session'
import type { ProjectionDefinition } from '@deepseek-ai/dsh-session-projection'
import {
  PROJECTION_KEY,
  type TimelineProjection,
  type TimelineProjectionEntry,
} from './client/projection-types.js'

/** 预览文本截断上限（与 client 的 PREVIEW_MAX 对齐，控制投影负载）。 */
export const MAX_TEXT_CHARS = 80

/**
 * 拼接 ContentBlock 列表中的文本块（核心块结构 { type: 'text', text }，
 * 防御式读取）。空白折叠 + 截断 80 字符。
 */
export function textOf(content: unknown): string {
  if (!Array.isArray(content)) return ''
  let out = ''
  for (const block of content) {
    if (block === null || typeof block !== 'object') continue
    const b = block as { type?: unknown; text?: unknown }
    if (b.type === 'text' && typeof b.text === 'string') out += b.text
  }
  return out.trim().slice(0, MAX_TEXT_CHARS)
}

/**
 * surface replace 会把一段 surface 节点从模型可见上下文剪掉（dsh-rewind
 * 的空 marker 就是这样干的）。时间线应同步丢掉落在 sourceEventSeqs 里的
 * 用户消息，否则回退后侧栏仍显示已撤回内容。压缩（compaction）不 shadow
 * 用户消息（marker 只替换中间过程节点），走不到删除分支。
 */
export function dropShadowedMessages(
  state: TimelineProjection,
  event: SessionEvent,
): TimelineProjection {
  // surfaceOp/sourceEventSeqs 只存在于 surface 事件变体上：先收窄类型
  if (event.type !== 'assistant/message') return state
  const op = event.surfaceOp
  if (op === null || typeof op !== 'object' || op.op !== 'replace') return state
  const shadowed = event.sourceEventSeqs
  if (!Array.isArray(shadowed) || shadowed.length === 0) return state
  const hide = new Set<number>()
  for (const seq of shadowed) {
    if (typeof seq === 'number' && Number.isFinite(seq)) hide.add(seq)
  }
  if (hide.size === 0) return state
  const next = state.messages.filter((m) => !hide.has(m.seq))
  return next.length === state.messages.length ? state : { messages: next }
}

const entrySchema = z.object({
  seq: z.number(),
  time: z.number(),
  text: z.string(),
  id: z.string().optional(),
})
const projectionSchema = z.object({ messages: z.array(entrySchema) })

/**
 * 会话投影单元：对会话中用户直接发送的消息做完整、持久的枚举。
 * 插件/工具注入的上下文虽然也走 `user/message` 事件，但它们的
 * source.kind 不同（plugin/tool…）——与聊天视图的节点组装器一样排除。
 * 用 satisfies 保留对象字面量推断（register 要求 wire 必填、key 字面量）。
 */
export const timelineProjection = {
  key: PROJECTION_KEY,
  stateSchema: projectionSchema,
  init: () => ({ messages: [] }),
  apply(state: TimelineProjection, event: SessionEvent) {
    if (event.type === 'user/message') {
      const data = event.data
      if (data.source === null || typeof data.source !== 'object' || data.source.kind !== 'user') {
        return state
      }
      const entry: TimelineProjectionEntry = {
        seq: event.seq,
        time: event.time,
        text: textOf(data.content),
        ...(typeof data.id === 'string' ? { id: data.id } : {}),
      }
      return { messages: [...state.messages, entry] }
    }
    if (event.type === 'assistant/message') {
      // 回退/其他 surface replace：从索引里移除被剪掉的用户消息
      return dropShadowedMessages(state, event)
    }
    return state
  },
  wire: {
    viewSchema: projectionSchema,
    view: (state: TimelineProjection) => state,
  },
  stateVersion: 1,
} satisfies ProjectionDefinition<'dshChatTimeline', TimelineProjection>
