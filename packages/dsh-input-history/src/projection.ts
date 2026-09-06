/**
 * host 半会话投影单元："dshInputHistory"。
 *
 * 对全会话日志（含未加载窗口的更早历史）fold 出用户直接发送的输入条目：
 * 只收录 append-origin 的 `user/message` 且 `source.kind === 'user'`（正常发送、
 * steering、slash 命令同口径），排除 context/plugin/tool 注入与模型面重排产生的
 * replace 副本；文本为多 text 块换行拼接的**完整原文**（不截断）。
 *
 * rewind 语义（design D3）：被模型面表面回退（assistant/message 的 surface
 * replace）剪掉的原 append 消息**仍保留**——历史以用户实际发送记录为准，
 * 本投影对已收录条目不做任何移除。
 *
 * 模式与官方 `turnOutline`/仓库 `dshChatTimeline` 同构：框架订阅 `session/event`
 * 驱动 apply（eager drive），值随 tail page 的 projections 块 seed + 控制流帧按
 * higher-seq-wins 推送到 client，无客户端折叠。
 */

import { z } from 'zod'
import type { SessionEvent } from '@deepseek-ai/dsh-session/types'
import { isAppendSurfaceEvent } from '@deepseek-ai/dsh-session/surface'
import {
  PROJECTION_KEY,
  type InputHistoryEntry,
  type InputHistoryState,
} from './client/projection-types.js'

/**
 * 官方 ProjectionDefinition 契约的最小兼容声明（duck-type）。
 *
 * 原因：官方类型的唯一出口在 dsh-session-projection 包根，而其根模块内部的
 * `import type { Session } from '@deepseek-ai/dsh-session'` 会把 dsh-session 包根的
 * `declare module '@deepseek-ai/cordis' { Context.sessions: SessionStore }`（host 侧
 * 声明）连入同一 tsc 程序，覆盖 client 侧 `ctx.sessions: ISessions` 的类型——本插件
 * 的 client 半（src/client/index.ts）依赖该真实类型，因此 host 半不能经过根模块；
 * 官方子路径 `dsh-session-projection/types` 与 `dsh-session/types`/`dsh-session/surface`
 * 均为该问题的例外出口（官方注释明示）。host 运行时 registry 按同一契约消费，
 * 字段与官方一一对应，升级时以官方 index.d.ts 对照校验。
 */
export interface ProjectionDefinitionLike<Key extends string, S> {
  key: Key
  stateSchema: z.ZodType<S>
  init: (header: unknown, inheritedEventCount: unknown) => S
  apply: (state: S, event: SessionEvent) => S
  wire: {
    viewSchema: z.ZodType<unknown>
    view: (state: S) => unknown
  }
  stateVersion: number
}

/**
 * 拼接 ContentBlock 列表中的文本块为完整原文：`type === 'text'` 且 `text` 为字符串；
 * 多块以换行分隔（与 client `deriveEntries` 一致）；**不截断、不 trim 每块**
 * （保留用户输入原貌；空白判定由调用方 trim 后判断）。
 */
export function textOf(content: unknown): string {
  if (!Array.isArray(content)) return ''
  let out = ''
  for (const block of content) {
    if (block === null || typeof block !== 'object') continue
    const b = block as { type?: unknown; text?: unknown }
    if (b.type !== 'text' || typeof b.text !== 'string') continue
    if (out !== '') out += '\n'
    out += b.text
  }
  return out
}

const entrySchema = z.object({
  seq: z.number(),
  time: z.number(),
  turn: z.number(),
  kind: z.literal('user'),
  text: z.string(),
})
const stateSchema = z.object({
  entries: z.array(entrySchema),
  currentTurn: z.number(),
})

/**
 * 单事件 fold（纯函数，供 apply 与单测）：
 * - `turn/start`：更新当前 turn 属主（entries 引用不变 → wire view 不变化、不推送）；
 * - append-origin 的 `user/message` + `source.kind === 'user'`：追加完整文本条目；
 * - `assistant/message` 的 surface replace（rewind）：不变更任何已收录条目（保留语义）；
 * - 其余事件（chunk/tool/边界/context 注入）：返回同一 state 引用。
 */
export function foldState(state: InputHistoryState, event: SessionEvent): InputHistoryState {
  switch (event.type) {
    case 'turn/start': {
      const turn = event.data?.turn ?? state.currentTurn
      if (turn === state.currentTurn) return state
      return { entries: state.entries, currentTurn: turn }
    }
    case 'user/message': {
      if (!isAppendSurfaceEvent(event)) return state
      const source = event.data?.source
      if (source === null || typeof source !== 'object' || source.kind !== 'user') return state
      const text = textOf(event.data?.content)
      if (text.trim() === '') return state
      const entry: InputHistoryEntry = {
        seq: event.seq,
        time: event.time,
        turn: state.currentTurn,
        kind: 'user',
        text,
      }
      return { entries: [...state.entries, entry], currentTurn: state.currentTurn }
    }
    default:
      return state
  }
}

/**
 * 投影单元定义。wire 视图直接输出条目数组（旧→新）：entries 数组引用只在
 * 新增条目时变化，turn 边界（currentTurn 更新）不触发 client 推送。
 */
export const dshInputHistoryProjection = {
  key: PROJECTION_KEY,
  stateSchema,
  init: () => ({ entries: [], currentTurn: 0 }),
  apply: foldState,
  wire: {
    viewSchema: z.array(entrySchema),
    view: (state: InputHistoryState) => state.entries,
  },
  stateVersion: 1,
} satisfies ProjectionDefinitionLike<'dshInputHistory', InputHistoryState>
