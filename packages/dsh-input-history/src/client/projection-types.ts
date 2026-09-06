/* eslint-disable @typescript-eslint/no-unused-vars -- 类型级 import：declare module 合并依赖这两个接口名 */
import type {
  SessionProjectionMap,
  SessionProjectionStateMap,
} from '@deepseek-ai/dsh-session-projection/types'

/** 会话投影 key：host 注册、client 读取的同一标识。 */
export const PROJECTION_KEY = 'dshInputHistory'

/** 投影条目：一条用户直接发送的输入（append-origin `user/message`，含 steering）。 */
export interface InputHistoryEntry {
  /** `user/message` 事件 seq（与快照 anchorSeq 同坐标系）。 */
  seq: number
  /** Unix epoch 毫秒。 */
  time: number
  /** 归属 turn（按最近一次 `turn/start`；首个 `turn/start` 之前的事件记 0 哨兵）。 */
  turn: number
  /** 来源分类：当前一律 'user'（host 不区分 steering，预留扩展）。 */
  kind: 'user'
  /** 完整文本（多 text 块换行拼接，host 侧**不截断**）。 */
  text: string
}

/** host 侧 fold 状态：条目索引 + 当前 turn 属主（内部字段，不进 wire）。 */
export interface InputHistoryState {
  /** 全会话用户输入索引（含未加载历史），旧→新。 */
  entries: InputHistoryEntry[]
  /** 最近一次 `turn/start` 的 turn 号；首个事件前为 0 哨兵。 */
  currentTurn: number
}

// 类型合并：把本插件的 key 加进官方投影类型表（host fold 状态 + client 读取视图）。
// wire 视图 = 条目数组（旧→新），turn 边界不产生新数组引用、不触发推送。
declare module '@deepseek-ai/dsh-session-projection/types' {
  interface SessionProjectionMap {
    dshInputHistory: readonly InputHistoryEntry[]
  }
  interface SessionProjectionStateMap {
    dshInputHistory: InputHistoryState
  }
}
