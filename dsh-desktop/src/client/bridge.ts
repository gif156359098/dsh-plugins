// 会话通知桥（Task 5）：客户端没有 session/event 原始事件流（调研报告 §2.1 ——
// 事件转发是宿主 allowlist，session/event 不在其上），桥对 ctx.sessions 的
// 快照做状态 diff：list（ObservableSnapshot<SessionListState>，service.d.ts:158）
// + per-session binding(id).session（SessionFace = ISession &
// ObservableSnapshot<ConversationSnapshot>，contract/session.d.ts:96），
// 检测 pendingInteraction / completed / lastAgentError / running 的升沿，
// 映射为壳通知 payload。task-done 双信号：completed 升沿（非选中会话语义）或
// running 下降沿（选中会话——官方 completed 恒不置位，见 checkSession 注释）。
//
// 与 brief Step 1 草稿字段的差异（以调研报告 §2 + 已安装 0.1.0-rc.6 类型为准）：
//  - deps.list.getSnapshot() 在真实 API 上返回 SessionListState
//    （{ ids, byId, current, phase, jobsBySession, currentAddress }，
//    sessions/service.d.ts:67-85），不是行数组；本桥的 BridgeDep.list 保留
//    "行数组"抽象，由 index.ts 装配时把 byId 行映射成 SessionRow。
//  - SessionSummary.pendingInteraction 的真实类型是
//    PendingInteractionStatus = 'approval' | 'plan-review' | 'question'
//    （sessions/pending.d.ts:14），不是 string。'plan-review' 没有对应通知
//    payload 类型（壳桥契约只有 approval|question|task-done|task-fail），
//    故不通知它，但类型忠实保留。
//  - SessionSummary.completed?: boolean（service.d.ts:50，absent = false）；
//    running: boolean（:46）。
//  - ConversationSnapshot.turnEnds 是 ReadonlyMap<number, number>
//    （turn 号 → turn/end 事件 seq，conversation.d.ts:381），不是草稿的
//    Array<{ status?; error? }>。turn/end 的成功/失败判别在快照上由
//    lastAgentError（string | null，:416）与 nodes 里的 TurnErrorNode
//    （kind: 'turn-error'，conversation.d.ts:139-149）体现；task-fail 判定
//    用 lastAgentError（与草稿一致）。
//  - ConversationSnapshot.pending 是 readonly PendingInteraction[]（:384），
//    不是草稿的 boolean；本桥不消费它，仅类型忠实。
//  - lastAgentError: string | null（:416），不是草稿的 unknown。
//  - 标题：SessionSummary 同时有 title?: string（:33，"absent until the host
//    projects one"）与 displayTitle: string（:35，"Human-facing label: durable
//    title, project basename, then session id"）；装配时用
//    displayTitle ?? title ?? id 填充 SessionRow.title。
//  - config(): BridgeConfig | null —— fix round 1 加 null（配置未加载 = 保守全关），
//    见 BridgeDep.config 的 JSDoc；brief 草稿为非 null 对象。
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

/** 通知 payload（与壳桥契约一致，camelCase + type）。 */
export interface NotifyPayload {
  type: 'approval' | 'question' | 'task-done' | 'task-fail'
  title: string
  body: string
  sessionId?: string
}

/** 真实类型：PendingInteractionStatus（sessions/pending.d.ts:14）。'plan-review' 无通知映射。 */
export type PendingInteractionStatus = 'approval' | 'plan-review' | 'question'

/** 列表行（真实来源 SessionSummary，service.d.ts:30-61；title 由装配层用 displayTitle 填充）。 */
export interface SessionRow {
  id: string
  title?: string
  running?: boolean
  pendingInteraction?: PendingInteractionStatus
  completed?: boolean
  /**
   * fork/spawn 谱系父会话（宿主 SessionSummary.parentSessionId，sessions.d.ts:194；
   * root 会话缺省）。区分子代理靠 origin，本字段仅类型忠实。
   */
  parentId?: string
  /** 会话是否作为子代理创建（宿主 SessionSummary.origin，service.d.ts:45）。 */
  origin?: 'subagent'
}

/** 单会话快照视图（真实来源 ConversationSnapshot，conversation.d.ts:367-417）。 */
export interface SessionSnapshotView {
  /** pending: readonly PendingInteraction[] —— 本桥不消费，仅类型忠实。 */
  pending: readonly { kind: 'approval' | 'question' }[]
  /** turnEnds: ReadonlyMap<number, number> —— 仅类型忠实（成功/失败判别见 lastAgentError）。 */
  turnEnds: ReadonlyMap<number, number>
  /** lastAgentError: string | null —— task-fail 判定源。 */
  lastAgentError: string | null
}

/** 通知开关配置快照（真实来源 DesktopConfig.notifications）。 */
export interface BridgeConfig {
  enabled: boolean
  approval: boolean
  question: boolean
  taskDone: boolean
  taskFail: boolean
  channel: string
}

export interface BridgeDep {
  /** 会话列表快照订阅：getSnapshot() / subscribe(fn)（ObservableSnapshot 语义）。 */
  list: {
    getSnapshot(): SessionRow[]
    subscribe(fn: () => void): () => void
  }
  /** 单会话快照获取（真实 API：ctx.sessions.binding(id)?.session，见文件头注释）。 */
  session(id: string): { getSnapshot(): SessionSnapshotView }
  /**
   * 通知开关配置；null = 配置尚未加载（保守语义：视为全关，任何通知都不发）。
   * fix round 1（review Finding）：start() 的基线 pass 在 apply 期同步运行，早于
   * 配置 GET 解析 —— 若此处回退"全默认开启"，已保存 enabled=false 的用户每次
   * 页面加载都会被基线 pass 绕过配置弹通知；null 使基线 pass 静默，配置加载后
   * 的订阅变化再按真实配置工作。
   */
  config(): BridgeConfig | null
  notify(payload: NotifyPayload): void
  /** 预留给未来限频（升沿检测已是主去重机制）；brief 接口原样保留。 */
  now(): number
  /** 通知文案翻译（locale 注入；key 见 locales.ts notif.*，{title} 为会话标题占位）。 */
  t(key: string, params?: Record<string, unknown>): string
}

/** 状态缓存：上次见过的 per-session 状态，用于升沿检测。 */
export interface SessionState {
  pendingInteraction?: PendingInteractionStatus
  completed?: boolean
  running?: boolean
  lastTurnError?: boolean
}

export function createBridge(deps: BridgeDep) {
  const seen = new Map<string, SessionState>()

  function emit(
    type: NotifyPayload['type'],
    title: string,
    body: string,
    sessionId?: string,
  ): void {
    const c = deps.config()
    // null = 配置未加载：保守全关（fix round 1，见 BridgeDep.config 注释）
    if (!c || !c.enabled) return
    const enabled =
      type === 'approval'
        ? c.approval
        : type === 'question'
          ? c.question
          : type === 'task-done'
            ? c.taskDone
            : c.taskFail
    if (!enabled) return
    deps.notify({ type, title, body, sessionId })
  }

  function checkSession(id: string, summary: SessionRow): void {
    const prev = seen.get(id) ?? {}
    const title = summary.title ?? id
    const { t } = deps
    // 权限申请：pendingInteraction 升沿 → approval（升沿即去重：同状态重复不重发）
    if (summary.pendingInteraction === 'approval' && prev.pendingInteraction !== 'approval') {
      emit('approval', t('notif.approvalTitle'), t('notif.approvalBody', { title }), id)
    }
    if (summary.pendingInteraction === 'question' && prev.pendingInteraction !== 'question') {
      emit('question', t('notif.questionTitle'), t('notif.questionBody', { title }), id)
    }
    // B3 惰性（2026-08-20）：summary 三字段（pendingInteraction/completed/running）
    // 无变化且缓存存在时跳过会话快照读取——列表重发布（无关字段变化）不再为每个
    // 会话构建快照对象。不变量：宿主侧整个回合 phase 保持 running，下降沿只发生在
    // 回合结束（完成/出错/取消）——lastAgentError 的任何新升沿必然伴随 running
    // 下降沿或 completed/pendingInteraction 变化；基线 pass（seen 空）时 prev 为
    // {}，三字段 diff 必然有变化 → 全量读取，与旧行为一致。
    const summaryChanged =
      prev.pendingInteraction !== summary.pendingInteraction ||
      prev.completed !== summary.completed ||
      prev.running !== summary.running
    const needSnapshot = summaryChanged || prev.lastTurnError === undefined
    let lastError: boolean
    if (needSnapshot) {
      const snap = deps.session(id).getSnapshot()
      // 任务失败：lastAgentError 升沿（string | null，非 undefined/null 即失败）
      lastError = snap.lastAgentError !== undefined && snap.lastAgentError !== null
    } else {
      // 快照未变化：沿用上次读取的 lastError 判定（不变量保证无新升沿）。
      lastError = prev.lastTurnError === true
    }
    if (lastError && prev.lastTurnError !== true) {
      emit('task-fail', t('notif.taskFailTitle'), t('notif.taskFailBody', { title }), id)
    }
    // 任务完成：completed 升沿（官方"完成提醒"语义，service.d.ts:49-50 —— 只在
    // 非选中会话置位，侧边栏绿点）或 running 下降沿（选中会话场景）。修复：
    // 官方 syncCompletedNotifications 用 running true→false 判定"完成"（client.js
    // prevRunning），但仅给非选中会话置 completed —— 当前会话内 AI 答完时
    // completed 恒为 false，原实现 task-done 永不触发（用户最小化等回答的场景）。
    // 宿主侧（dsh-agent-loop）整个回合 phase 保持 running（含审批/提问等待），
    // 下降沿只发生在回合结束（完成/出错/取消）；基线 pass 时 prev.running 为
    // undefined，已 idle 的会话不误报。排除 lastError（失败走 task-fail 分支）
    // 与 pendingInteraction（等待交互另有通知；防宿主版本差异把等待期置 idle）。
    // 子代理排除（fix round 2）：origin: 'subagent' 的会话是主代理派发的子任务，
    // 主代理可能一次性并行调多个子代理 —— 任一子代理完成都不等于主任务完成，
    // 不冒充"任务完成"通知；approval/question/task-fail 对子代理仍正常通知
    // （等待交互与失败仍需用户知情）。fork 子会话（有 parentId、无 subagent
    // origin）是独立用户任务，不受影响。
    const completedEdge = summary.completed === true && prev.completed !== true
    const runningEdge = prev.running === true && summary.running === false
    const isSubagent = summary.origin === 'subagent'
    if (
      !isSubagent &&
      !lastError &&
      !summary.pendingInteraction &&
      (completedEdge || runningEdge)
    ) {
      emit('task-done', t('notif.taskDoneTitle'), t('notif.taskDoneBody', { title }), id)
    }
    seen.set(id, {
      pendingInteraction: summary.pendingInteraction,
      completed: summary.completed,
      running: summary.running,
      lastTurnError: lastError,
    })
  }

  function onListChange(): void {
    const items = deps.list.getSnapshot()
    for (const s of items) checkSession(s.id, s)
  }

  return {
    start(): () => void {
      onListChange()
      return deps.list.subscribe(onListChange)
    },
    /** 测试用：重置状态缓存。 */
    _reset(): void {
      seen.clear()
    },
  }
}
