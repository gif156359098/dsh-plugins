/**
 * host 会话输入索引：从 append-only 会话日志 fold 用户直接发送的输入条目
 * （完整文本、窗口无关），随 `session/event` firehose 增量 O(1) 维护。
 *
 * 收录口径（沿袭 v0.1.2 投影版已验证语义）：
 * - 仅 append-origin 的 `user/message` 且 `data.source.kind === 'user'`
 *   （正常发送与 steering 同口径）；context/plugin/tool 注入排除；
 * - 模型面重排/重放（surfaceOp=replace，含 rewind 与 compaction 的
 *   checkpoint 副本）不收录；已收录条目**不因**后续模型面替换/压缩移除
 *   —— 历史以用户实际发送记录为准；
 * - 空文本（纯图片/空）跳过；多 text 块以换行拼接**完整原文**（不截断）。
 */

import type { SessionEvent } from '@deepseek-ai/dsh-session/types'
import { isAppendSurfaceEvent } from '@deepseek-ai/dsh-session/surface'

/** 一条用户直接发送的输入（完整文本）。 */
export interface InputEntry {
  /** `user/message` 事件 seq（与会话日志同一坐标系）。 */
  seq: number
  /** Unix epoch 毫秒。 */
  time: number
  /** 归属 turn（按最近一次 `turn/start`；首个 `turn/start` 前记 0 哨兵）。 */
  turn: number
  /** 完整文本（多 text 块换行拼接、不截断）。 */
  text: string
}

/** 单个会话的 fold 状态。 */
export interface SessionInputIndex {
  /** 全会话用户输入（旧→新；含未加载历史，窗口无关）。 */
  entries: InputEntry[]
  /** 最近一次 `turn/start` 的 turn 号；首个事件前为 0 哨兵。 */
  currentTurn: number
}

/** 拼接 ContentBlock 列表中的文本块为完整原文（与 client 派生一致）。 */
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

/** 状态起始（空日志 / 会话创建）。 */
export function emptyIndex(): SessionInputIndex {
  return { entries: [], currentTurn: 0 }
}

/**
 * 单事件 fold（纯函数，供增量与 cold 构建复用）：
 * - `turn/start`：更新当前 turn 属主（指向更新）——不产生条目；
 * - append-origin `user/message` + `source.kind === 'user'`：追加完整文本条目；
 * - `user/message` / `assistant/message` 的 surface replace（v2 官方 compaction
 *   checkpoint 为 user/message 形态；v1 为 assistant/message 形态）：
 *   不修改任何已收录条目（保留语义）；
 * - 其余事件：返回同一 state 引用。
 */
export function foldInto(state: SessionInputIndex, event: SessionEvent): SessionInputIndex {
  switch (event.type) {
    case 'turn/start': {
      // 原地更新 currentTurn（避免调用方丢弃返回值时 turn 归属丢失）
      const turn = (event.data as { turn?: number } | undefined)?.turn ?? state.currentTurn
      state.currentTurn = turn
      return state
    }
    case 'user/message': {
      if (!isAppendSurfaceEvent(event)) return state
      const source = (event.data as { source?: unknown } | undefined)?.source
      if (
        source === null ||
        typeof source !== 'object' ||
        (source as { kind?: unknown }).kind !== 'user'
      ) {
        return state
      }
      const text = textOf((event.data as { content?: unknown } | undefined)?.content)
      if (text.trim() === '') return state
      state.entries.push({
        seq: event.seq,
        time: event.time,
        turn: state.currentTurn,
        text,
      })
      return state
    }
    default:
      return state
  }
}

/** 从完整事件列表一次性 fold（cold 构建/插件晚于会话启动）。 */
export function buildIndex(events: readonly SessionEvent[]): SessionInputIndex {
  const state = emptyIndex()
  for (const event of events) foldInto(state, event)
  return state
}

/**
 * 会话输入索引存储：按会话 id 维护 fold 结果，LRU 上限防泄漏。
 * 线程模型：host 单线程（cordis 事件同步派发），无需锁。
 */
export class InputIndexStore {
  private readonly sessions = new Map<string, SessionInputIndex>()

  constructor(private readonly limit = 16) {}

  /** 获取或创建会话索引（无则空索引）。 */
  ensure(id: string): SessionInputIndex {
    const existing = this.sessions.get(id)
    // Map 迭代序即插入序；命中时重插到末尾（末尾 = 最近使用）
    if (existing !== undefined) {
      this.sessions.delete(id)
      this.sessions.set(id, existing)
      return existing
    }
    const created = emptyIndex()
    this.sessions.set(id, created)
    this.evictIfNeeded()
    return created
  }

  /** 增量 fold 一个 committed 事件。 */
  apply(id: string, event: SessionEvent): void {
    const state = this.ensure(id)
    foldInto(state, event)
    // ensure 已把该会话移到 LRU 末尾（无额外操作）
  }

  /** cold 构建：用完整事件列表填充（替换现有）。 */
  replace(id: string, events: readonly SessionEvent[]): SessionInputIndex {
    const state = buildIndex(events)
    this.sessions.delete(id)
    this.sessions.set(id, state)
    this.evictIfNeeded()
    return state
  }

  /** 当前已 fold 的条目（旧→新）；未建索引返回 undefined。 */
  entriesOf(id: string): readonly InputEntry[] | undefined {
    const state = this.sessions.get(id)
    if (state === undefined) return undefined
    // LRU touch
    this.sessions.delete(id)
    this.sessions.set(id, state)
    return state.entries
  }

  /** 会话销毁时移除。 */
  drop(id: string): void {
    this.sessions.delete(id)
  }

  private evictIfNeeded(): void {
    while (this.sessions.size > this.limit) {
      const oldest = this.sessions.keys().next().value
      if (oldest === undefined) break
      this.sessions.delete(oldest)
    }
  }
}
