import { z } from 'zod'
import { isReplacementSurfaceEvent, type SessionEvent } from '@deepseek-ai/dsh-session'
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
 * surface replace 会把一段 surface 节点从模型可见上下文剪掉。时间线应同步
 * 丢掉落在 sourceEventSeqs 里的用户消息，否则回退后侧栏仍显示已撤回内容。
 *
 * 载体随 DSH 版本演进（本投影兼容两代）：
 * - v0.1.2（0.1.2-rc.1）：rewind 空 marker 由 assistant/message 的 replace
 *   承载（sourceEventSeqs = 被 shadow 的节点 seq）；
 * - v0.1.3（0.1.3-alpha.2，Session format v2）：assistant/message 内嵌
 *   provider stream 后禁止携带 sourceEventSeqs（SurfaceIntent 类型为 never
 *   且运行时 throw），replace 改由其他 surface 事件承载——官方 compaction
 *   checkpoint = user/message 的 replace（source.kind=plugin，
 *   sourceEventSeqs = [summarySeq, start, end]）。v1 日志加载时亦按 v2 迁移。
 * 因此这里对任意 surface 事件的 replace 一律处理（官方 isReplacementSurfaceEvent
 * 守卫：type 在 surface 事件集内且 surfaceOp 为 replace 变体），sourceEventSeqs
 * 的语义两代一致（被 shadow 的节点 seq）。
 */
export function dropShadowedMessages(
  state: TimelineProjection,
  event: SessionEvent,
): TimelineProjection {
  // 官方守卫收窄：任意 surface 事件的 replace 变体（含 user/message 的
  // compaction checkpoint 与 v1 遗留的 assistant/message 空 marker）。
  if (!isReplacementSurfaceEvent(event)) return state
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
    // v0.1.3（Session format v2）适配：surface replace 可由任意 surface 事件
    // 承载——官方 compaction checkpoint 为 user/message + replace +
    // source.kind=plugin，v1 则为 assistant/message + replace。统一先处理剪除
    //（非 replace 事件返回同一引用，零下游工作），再做追加判定。
    const dropped = dropShadowedMessages(state, event)
    if (dropped !== state) return dropped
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
    return state
  },
  wire: {
    viewSchema: projectionSchema,
    view: (state: TimelineProjection) => state,
  },
  stateVersion: 1,
} satisfies ProjectionDefinition<'dshChatTimeline', TimelineProjection>
