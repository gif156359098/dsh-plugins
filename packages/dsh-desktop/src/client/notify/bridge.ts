// 通知桥 IO 编排：订阅官方信号源 → 交给 policy 判定 → 翻译文案 → 调壳桥。
//
// 信号源（全部官方、0.1.5-rc.2 起可用）：
//  - ctx.sessions.list（会话行 + host 全量投影 + jobsBySession + 家族聚合，见 signals.ts）；
//  - ctx.remote 的 api-session/activity（仅真人消息）/ status（运行位）/ error（失败）；
//  - ctx.uiSession.sessionStatus（待用户交互 + 完成未读；0.1.6-alpha.2 起取代 pendingInteractions）。
// remote / pending 缺失时降级：仍可凭列表边沿与家族聚合工作（见 policy.hasActivitySource）。
//
// 失败信息（lastError）采用惰性读取：仅在 run/completed 变化或已有错误记录时读一次
// binding(id).session 快照（保留旧实现的 B3 惰性精神），错误未清除前持续压制「任务完成」。
import type { SessionStatusSnapshot } from '@deepseek-ai/dsh-client-ui-session/client'
import { createPolicy, type NotifyConfig, type PolicyAction, type PolicyEvent } from './policy'
import { todoProgress, type NotifyListState, type NotifyRow } from './signals'

/**
 * 官方会话 UI 状态 → 判定层「待用户交互」窄面（kind 缺席即无交互）。
 * 0.1.6-alpha.2：ctx.uiSession.pendingInteractions 已移除，改由 sessionStatus 快照派生。
 */
function pendingFrom(status: SessionStatusSnapshot): ReadonlyMap<string, { kind: string }> {
  const out = new Map<string, { kind: string }>()
  for (const [id, st] of status) {
    const kind = st.pendingInteraction?.kind
    if (typeof kind === 'string' && kind !== '') out.set(id, { kind })
  }
  return out
}

declare global {
  interface Window {
    /** 壳注入桥（dsh-desktop-shell，Tauri webview initialization script）。 */
    __dshDesktop?: {
      notify(payload: NotifyPayload): void
      /** 沉浸状态通知壳（shell.overlay 联动）：true 隐藏悬浮标题栏窗口按钮。 */
      setOverlay?(open: boolean): void
    }
  }
}

/** 通知 payload（与壳桥契约一致；壳 lib.rs 只校验 title/body 非空）。 */
export interface NotifyPayload {
  type: 'approval' | 'question' | 'task-done' | 'task-fail'
  title: string
  body: string
  sessionId?: string
}

/** 官方转发事件名（本桥消费的三个）。 */
export type RemoteEventName = 'api-session/activity' | 'api-session/status' | 'api-session/error'

export interface NotifyDep {
  list: { getSnapshot(): NotifyListState; subscribe(fn: () => void): () => void }
  /** 官方转发事件通道；缺失 = 降级部署（无「真人消息」信号）。 */
  remote?: {
    on(event: RemoteEventName, fn: (...args: unknown[]) => void): () => void
  }
  /**
   * 官方会话 UI 状态源（dsh-client-ui-session 的 ctx.uiSession.sessionStatus）。
   * 0.1.6-alpha.2 起 pendingInteractions 已移除：待用户交互（pendingInteraction）
   * 与完成未读（completionUnread）统一由该快照按 sessionId 提供。
   */
  status: {
    getSnapshot(): SessionStatusSnapshot
    subscribe(fn: () => void): () => void
  }
  /** 失败信息兜底（官方 binding(id).session.getSnapshot().lastAgentError）。 */
  session(id: string): { getSnapshot(): { lastAgentError: string | null } }
  /** 通知开关；null = 配置尚未加载（保守语义：静默，且不消费纪元）。 */
  config(): NotifyConfig | null
  notify(payload: NotifyPayload): void
  /** 通知文案翻译（locale 注入；key 见 locales.ts notif.*）。 */
  t(key: string, params?: Record<string, unknown>): string
  now(): number
  /** 一次性延时调度；返回取消函数（生产为 setTimeout，测试注入替身）。 */
  setTimer(fn: () => void, ms: number): () => void
}

export function createNotifyBridge(deps: NotifyDep) {
  const policy = createPolicy()
  /** 计时器：key = sessionId:token（同会话同 token 只保留一个）。 */
  const timers = new Map<string, () => void>()
  /** 上报给判定层的失败消息（sessionId → message；快照与事件两源合并）。 */
  const errors = new Map<string, string>()
  /** 来自 api-session/error 的失败消息（快照可能滞后或只报会话级错误，故单独保留）。 */
  const eventErrors = new Map<string, string>()
  /** 上次为哪个运行位做过失败信息同步（运行位变化 = 需要重新读快照）。 */
  const syncedRunning = new Map<string, boolean>()
  let rows = new Map<string, NotifyRow>()
  let disposed = false

  const cancelTimers = (): void => {
    for (const cancel of timers.values()) cancel()
    timers.clear()
  }

  /** 惰性刷新某会话的失败信息：事件消息优先于空快照，快照消息优先于事件消息。 */
  function syncError(id: string): void {
    let snapshotMessage: string | null = null
    try {
      snapshotMessage = deps.session(id).getSnapshot().lastAgentError
    } catch {
      // binding 未就绪：不影响通知主流程（按无快照处理）
    }
    const message =
      snapshotMessage !== null && snapshotMessage !== ''
        ? snapshotMessage
        : (eventErrors.get(id) ?? null)
    if (message === null) errors.delete(id)
    else errors.set(id, message)
  }

  function bodyForTaskDone(row: NotifyRow | undefined, title: string, reason: string): string {
    if (reason === 'stuck') {
      const count = stuckCount(row)
      return deps.t('notif.taskDoneStuckBody', { title, count: String(count) })
    }
    const progress = todoProgress(row?.todos ?? null)
    if (progress === null) return deps.t('notif.taskDoneBody', { title })
    return deps.t('notif.taskDoneProgressBody', {
      title,
      done: String(progress.done),
      total: String(progress.total),
    })
  }

  function stuckCount(row: NotifyRow | undefined): number {
    if (row === undefined) return 0
    const descendants = deps.list.getSnapshot().runningDescendants.get(row.id) ?? 0
    const jobs = deps.list.getSnapshot().runningJobs.get(row.id) ?? 0
    return descendants + jobs
  }

  /** 执行 policy 动作（emit → 文案 + 壳桥；schedule → 计时器）。 */
  function run(actions: readonly PolicyAction[], fromTimer: boolean): void {
    for (const action of actions) {
      if (action.kind === 'schedule') {
        // 计时器自触发的那一轮不再续排 settle：避免抑制期间 2s 轮询；真实信号到来会重新安排
        if (fromTimer) continue
        const key = `${action.sessionId}:${action.token}`
        timers.get(key)?.()
        timers.set(
          key,
          deps.setTimer(() => {
            timers.delete(key)
            if (!disposed) refresh(true)
          }, action.delayMs),
        )
        continue
      }
      const config = deps.config()
      if (config === null || !config.enabled) continue
      const enabled =
        action.type === 'approval'
          ? config.approval
          : action.type === 'question'
            ? config.question
            : action.type === 'task-done'
              ? config.taskDone
              : config.taskFail
      if (!enabled) continue
      const row = rows.get(action.sessionId)
      const title = row?.title ?? action.sessionId
      const sessionId = action.sessionId
      if (action.type === 'approval') {
        deps.notify({
          type: 'approval',
          title: deps.t('notif.approvalTitle'),
          body: deps.t('notif.approvalBody', { title }),
          sessionId,
        })
        continue
      }
      if (action.type === 'question') {
        const planReview = action.reason === 'pending:plan-review'
        deps.notify({
          type: 'question',
          title: deps.t(planReview ? 'notif.planReviewTitle' : 'notif.questionTitle'),
          body: deps.t(planReview ? 'notif.planReviewBody' : 'notif.questionBody', { title }),
          sessionId,
        })
        continue
      }
      if (action.type === 'task-fail') {
        deps.notify({
          type: 'task-fail',
          title: deps.t('notif.taskFailTitle'),
          body: deps.t('notif.taskFailBody', { title }),
          sessionId,
        })
        continue
      }
      deps.notify({
        type: 'task-done',
        title: deps.t('notif.taskDoneTitle'),
        body: bodyForTaskDone(row, title, action.reason),
        sessionId,
      })
    }
  }

  /** 一次完整求值：抓快照 → 惰性同步失败信息 → policy.step → 执行动作。 */
  function refresh(fromTimer = false): void {
    if (disposed) return
    const state = deps.list.getSnapshot()
    rows = new Map(state.rows.map((row) => [row.id, row]))
    for (const row of state.rows) {
      const synced = syncedRunning.get(row.id)
      const rising = synced === false && row.running === true
      // 新一轮开始 → 清掉上一轮的事件级失败消息
      if (rising) eventErrors.delete(row.id)
      if (synced === undefined || synced !== row.running || errors.has(row.id)) {
        syncError(row.id)
      }
      syncedRunning.set(row.id, row.running)
    }
    const events: PolicyEvent[] = [{ kind: 'list' }]
    const actions = policy.step({
      state,
      pending: pendingFrom(deps.status.getSnapshot()),
      config: deps.config(),
      lastError: errors,
      hasActivitySource: deps.remote !== undefined,
      now: deps.now(),
      events,
    })
    run(actions, fromTimer)
  }

  return {
    start(): () => void {
      refresh()
      const unsubscribes: Array<() => void> = []
      unsubscribes.push(deps.list.subscribe(() => refresh()))
      unsubscribes.push(deps.status.subscribe(() => refresh()))
      const remote = deps.remote
      if (remote !== undefined) {
        const bind = (event: RemoteEventName, handler: (...args: unknown[]) => void): void => {
          try {
            unsubscribes.push(remote.on(event, handler))
          } catch {
            // 事件通道个别部署不可用：忽略该通道，其余功能照常
          }
        }
        bind('api-session/activity', (sessionId) => {
          const id = String(sessionId)
          const actions = policy.step({
            state: deps.list.getSnapshot(),
            pending: pendingFrom(deps.status.getSnapshot()),
            config: deps.config(),
            lastError: errors,
            hasActivitySource: true,
            now: deps.now(),
            events: [{ kind: 'activity', sessionId: id }],
          })
          run(actions, false)
        })
        bind('api-session/status', (sessionId, running) => {
          if (running !== false) return
          const id = String(sessionId)
          syncError(id)
          const actions = policy.step({
            state: deps.list.getSnapshot(),
            pending: pendingFrom(deps.status.getSnapshot()),
            config: deps.config(),
            lastError: errors,
            hasActivitySource: true,
            now: deps.now(),
            events: [{ kind: 'edge', sessionId: id }],
          })
          run(actions, false)
        })
        bind('api-session/error', (sessionId, message) => {
          const id = String(sessionId)
          if (typeof message === 'string' && message !== '') eventErrors.set(id, message)
          else eventErrors.delete(id)
          syncError(id)
          refresh()
        })
      }
      return () => {
        disposed = true
        for (const off of unsubscribes) {
          try {
            off()
          } catch {
            // 退订异常不影响卸载
          }
        }
        cancelTimers()
      }
    },
    /** 测试用：清空判定状态与计时器。 */
    _reset(): void {
      policy.reset()
      cancelTimers()
      errors.clear()
      eventErrors.clear()
      syncedRunning.clear()
      rows = new Map()
    },
  }
}
