/* eslint-disable @typescript-eslint/no-unused-vars -- 类型级 import：declare module 合并依赖这两个接口名 */
import type {
  SessionProjectionMap,
  SessionProjectionStateMap,
} from '@deepseek-ai/dsh-session-projection/types'

/** 会话投影 key：host 注册、client 读取的同一标识。 */
export const PROJECTION_KEY = 'dshChatTimeline'

/** 投影条目：一条用户消息（seq 为日志事件 seq，与快照 anchorSeq 同坐标系）。 */
export interface TimelineProjectionEntry {
  seq: number
  time: number
  /** 预览文本（host 侧已截断到 80 字符）。 */
  text: string
  /** 持久消息 id（用于重建锚点/跳转）。 */
  id?: string
}

/** 投影状态/视图：全会话用户消息索引（含未加载历史）。 */
export interface TimelineProjection {
  messages: TimelineProjectionEntry[]
}

// 类型合并：把本插件的 key 加进官方投影类型表（host fold 状态 + client 读取视图）。
declare module '@deepseek-ai/dsh-session-projection/types' {
  interface SessionProjectionMap {
    dshChatTimeline: TimelineProjection
  }
  interface SessionProjectionStateMap {
    dshChatTimeline: TimelineProjection
  }
}
