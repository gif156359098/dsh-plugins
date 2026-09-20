/**
 * 当前主视图会话解析（0.1.6-alpha.2 官方契约变更的适配点）。
 *
 * ## 为什么要单独一个模块
 *
 * 0.1.6-alpha.2 起官方 `SessionListState` **不再携带 `current`**——
 * `ISessions.list` 的注释写明「Host catalog and local reference-source counts;
 * navigation belongs to view owners」（会话导航归视图所有者，列表快照只描述
 * 目录与本地引用计数）。旧实现读 `ctx.sessions.list.getSnapshot().current`
 * 于是恒为 `undefined`，插件三处静默失效、且 console 零报错：
 *   1. `cache.reset(undefined)` → `ensureLoaded` 早退 → 从不请求
 *      `/api/dsh-input-history`（实测 resource timing 零命中）；
 *   2. `currentInput()` 解析不到 SessionInput → keydown 直接 return；
 *   3. `menuClosed()` catch 分支保守返回 false → 连菜单守卫都过不去。
 * 表现就是「徽标永不出现、↑/↓ 毫无反应」。
 *
 * ## 官方判据
 *
 * 主区域显示的会话 = 被 `mainView` 引用持有的那个会话。官方多个包
 * （ui-layout、ui-workspace、ui-cordis、settings-general）统一这样取当前会话：
 *
 * ```ts
 * Object.values(state.byId).find((s) => (s.retainedBy.mainView ?? 0) > 0)?.id
 * ```
 *
 * 本模块即时该判据的唯一落点：`ui-workspace` 的 `openSession()` 会同步替换它
 * 持有的 `mainView` 引用（`sessions.retain(target, { source: 'mainView' })`），
 * 列表快照的 `byId[id].retainedBy.mainView` 随之变化，因此订阅 list 快照即可
 * 感知会话切换。空白新会话（Hero，未选工作区）没有 mainView 持有 →
 * `undefined`，与旧 `current` 的空白语义一致。
 */

import type {
  SessionListState,
  SessionSummary,
} from '@deepseek-ai/dsh-api-session-controller/client'
import type { SessionId } from '@deepseek-ai/dsh-session/types'

/** 本地引用来源标签（`retainedBy` 的键，由 ui-session 声明合并扩展）。 */
const MAIN_VIEW_SOURCE = 'mainView'

/** 该会话是否正被主视图持有（即当前显示在 main 区域）。 */
function isMainViewSession(summary: SessionSummary): boolean {
  // retainedBy 的键集合由 `dsh-client-ui-session` 声明合并提供（本插件不依赖该
  // 包），且官方 ISessions 把它标成 Partial<Record<SessionReferenceSource, number>>。
  // 这里按「最小结构面」读取唯一需要的那个键，缺失即视为未持有。
  const retainedBy = summary.retainedBy as unknown as
    Readonly<Record<string, number | undefined>> | undefined
  return (retainedBy?.[MAIN_VIEW_SOURCE] ?? 0) > 0
}

/**
 * 解析当前主视图会话 id；没有主视图会话（空白新会话 / 列表未就绪）返回 undefined。
 *
 * @param state - `ctx.sessions.list.getSnapshot()` 的取值。
 */
export function currentSessionId(state: SessionListState | undefined): SessionId | undefined {
  if (state === undefined) return undefined
  for (const summary of Object.values(state.byId ?? {})) {
    if (summary !== undefined && isMainViewSession(summary)) return summary.id
  }
  return undefined
}
