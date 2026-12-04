/**
 * 快捷键目标会话解析（快捷键没有目标元素，必须自己挑一个会话）。
 *
 * ## 为什么不用 focusin 记录“最近获得焦点的会话”
 *
 * 旧实现只靠 PhraseButton 在 `[data-composer-seat]` 上监听 `focusin` 写入
 * `bus.active`。焦点从未进过 composer（例如用户在读对话正文、刚切完会话还没点输入框）
 * 时 `bus.active` 恒为 `undefined`，快捷键就完全失效——这正是“必须鼠标点一下输入框
 * 才能用快捷键”的根因之一。
 *
 * ## 官方判据
 *
 * 主区域显示的会话 = 被 `mainView` 引用持有的那个会话（0.1.6-alpha.2 起
 * `SessionListState` 不再携带 `current`，导航归视图所有者）。官方多个包统一这样取：
 *
 * ```ts
 * Object.values(state.byId).find((s) => (s.retainedBy.mainView ?? 0) > 0)?.id
 * ```
 *
 * 同款判据在本仓库的落地样板：`packages/dsh-input-history/src/client/session-current.ts`。
 */
import type { SessionListState } from '@deepseek-ai/dsh-api-session-controller/client'
import type { SessionId } from '@deepseek-ai/dsh-session/types'

/** 本地引用来源标签（`retainedBy` 的键，由 ui-session 声明合并扩展）。 */
const MAIN_VIEW_SOURCE = 'mainView'

/**
 * 解析当前主视图会话 id；没有主视图会话（空白新会话 / 列表未就绪）返回 undefined。
 *
 * @param state - `ctx.sessions.list.getSnapshot()` 的取值。
 */
export function currentSessionId(state: SessionListState | undefined): SessionId | undefined {
  if (state === undefined) return undefined
  for (const summary of Object.values(state.byId ?? {})) {
    if (summary === undefined) continue
    // retainedBy 的键集合由 dsh-client-ui-session 声明合并提供（本插件不依赖该包），
    // 这里按“最小结构面”只读唯一需要的那个键，缺失即视为未持有。
    const retainedBy = summary.retainedBy as unknown as
      Readonly<Record<string, number | undefined>> | undefined
    if ((retainedBy?.[MAIN_VIEW_SOURCE] ?? 0) > 0) return summary.id
  }
  return undefined
}

/** 快捷键解析会话时依次尝试的来源。 */
export interface TargetSessionSources {
  /** 主视图当前会话（最可靠）。 */
  current?: string | undefined
  /** 最近一次 composer 获得焦点的会话（兜底）。 */
  active?: string | undefined
  /** 曾开过面板的第一个会话（最后兜底）。 */
  first?: string | undefined
}

/**
 * 按优先级挑选快捷键目标会话。
 *
 * 主视图会话优先：焦点在对话正文（region === 'page'）时 `active` 是上一次的残留值，
 * 而用户真正想操作的是眼前这个会话。
 */
export function pickTargetSession(sources: TargetSessionSources): string | undefined {
  return sources.current ?? sources.active ?? sources.first
}
