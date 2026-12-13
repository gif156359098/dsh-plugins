/**
 * 官方会话列表快照的鸭子类型。
 *
 * 0.3.0 起 `SessionListState.byId` 的键是品牌化 `SessionId`（`string & { [BRAND]: 'SessionId' }`），
 * 因此本包过去那套 `Readonly<Record<string, …>>` 鸭子类型不再能从 `ctx.sessions.list` 赋值
 * （TS2345：两种索引签名不兼容）。这里直接引用官方 `SessionSummary`，只额外补一个可选
 * `archived` 用于兼容旧数据；按普通字符串取行时走 `rowOf()` 收拢那一处断言。
 */
import type { SessionSummary } from '@deepseek-ai/dsh-api-session-controller/client'
import type { SessionId } from '@deepseek-ai/dsh-session/types'

/** 列表行：官方摘要 + 可选归档标记（官方 0.3.0 的归档集合改由 workspaces.list 提供）。 */
export type SessionRowLike = SessionSummary & { readonly archived?: boolean }

/** `byId` 的形状：键是品牌化 SessionId，不能写成 `Record<string, …>`。 */
export type SessionRowsLike = Readonly<Record<SessionId, SessionRowLike>>

/** `ctx.sessions.list.getSnapshot()` 的最小形状。 */
export interface SessionListLike {
  readonly ids: readonly string[]
  readonly byId: SessionRowsLike
  /** 官方快照的阶段位：pending 表示宿主还在加载会话索引。 */
  readonly phase?: string
}

/** 只读 + 订阅的列表源（官方 ObservableSnapshot 的结构子集）。 */
export interface SessionSource {
  getSnapshot(): SessionListLike
  subscribe(listener: () => void): () => void
}

/** 按普通字符串取行（品牌化键的唯一断言点）。 */
export function rowOf(rows: SessionRowsLike, id: string): SessionRowLike | undefined {
  return rows[id as SessionId]
}
