// 通知桥信号层：把官方 SessionListState 快照归一化为判定所需的事实（纯函数，无 IO）。
//
// 官方事实（0.1.6-alpha.2，改动前先核对该包类型）：
//  - 每个会话行携带 host 计算的投影值（projectionValues: Partial<SessionProjectionMap>），
//    本模块消费其中的 inbox / goal / todos；
//  - 行字段：{ id, displayTitle, title?, running, parentId?, origin?, updatedAt }；
//    （0.1.6-alpha.2 移除了行字段 completed：完成提醒迁到 ui-session 的
//     SessionStatus.completionUnread，随 ctx.uiSession.sessionStatus 快照按 id 传入）；
//  - 0.1.7-alpha.1 起行字段 jobsBySession **已删除**：官方客户端 job 花名册改为
//    「按被观察会话引用计数的流」（dsh-api-job-controller/client 的 IJobs.watchRows，
//    官方 dsh-client-ui-jobs 只观察当前打开的会话），host 侧也不再为全会话投影 job 事实。
//    这里退化为「尽力而为」：只对恰好被观察的会话计数（见 indexRunningJobs），
//    语义上只会**少**报 jobs ⇒ busy 判定偏保守，最坏是通知早发一条，不会漏发。
//  - 「运行中的子代理后代」聚合按官方 indexSubagentDescendants 的语义实现
//    （只统计 origin==='subagent' 的行，沿 parentId 链向上为每级祖先累加，带 seen 防环）。
import type {
  SessionListState,
  SessionSummary,
} from '@deepseek-ai/dsh-api-session-controller/client'
import type { SessionStatusSnapshot } from '@deepseek-ai/dsh-client-ui-session/client'

/**
 * 本插件消费的投影键（官方 SessionProjectionMap 的合并键，来源：dsh-tool-todo 的 todos、
 * dsh-agent 的 inbox、dsh-goal 的 goal）。此处单独声明窄面而非引入三个官方包：
 * 投影键是附加式演进，键改名只导致「该事实缺席」（降级），不会像行字段那样静默误判；
 * 取值时仍做形状防御，异常形状按缺席处理。
 */
interface NotifyProjections {
  todos?: readonly { status: string }[] | null
  inbox?: { 'next-turn'?: readonly unknown[]; 'next-step'?: readonly unknown[] } | null
  goal?: { goal?: { phase?: string } } | null
}

/** 判定用会话行（官方行的归一化子集；title 已解析；投影已折算成标量）。 */
export interface NotifyRow {
  id: string
  title: string
  running: boolean
  completed: boolean
  origin?: 'subagent'
  parentId?: string
  updatedAt: number
  /** todo 投影；null = 从未写过。仅用于通知正文进度，不参与完成判定。 */
  todos: readonly { status: 'pending' | 'in_progress' | 'completed' }[] | null
  /** inbox 投影中 next-turn + next-step 的待处理条数。 */
  inboxPending: number
  /** goal 投影处于 active（会自动续轮，不能算「任务完成」）。 */
  goalActive: boolean
}

/** 一次列表快照归一化后的判定输入。 */
export interface NotifyListState {
  rows: readonly NotifyRow[]
  /** sessionId → 未结束（running/stopping）的后台 job 数。 */
  runningJobs: ReadonlyMap<string, number>
  /** sessionId → 运行中的（含多级）子代理后代数。 */
  runningDescendants: ReadonlyMap<string, number>
}

/** 未结束的后台 job 状态（其余视为已结束）。 */
const OPEN_JOB_STATUSES: ReadonlySet<string> = new Set(['running', 'stopping'])

/** 会话显示名：displayTitle → title → id（官方 displayTitle 由 host 派生，缺省时兜底）。 */
function titleOf(summary: SessionSummary): string {
  if (summary.displayTitle !== undefined && summary.displayTitle !== '') return summary.displayTitle
  return summary.title ?? summary.id
}

/**
 * 沿 parentId 链聚合「运行中的子代理后代」数（官方 indexSubagentDescendants 的等价实现）。
 * 只统计 origin === 'subagent' 的行；链上遇到非子代理祖先即停止；seen 防环。
 */
export function indexRunningDescendants(rows: readonly NotifyRow[]): ReadonlyMap<string, number> {
  const byId = new Map<string, NotifyRow>()
  for (const row of rows) byId.set(row.id, row)
  const indexed = new Map<string, number>()
  for (const descendant of rows) {
    if (descendant.origin !== 'subagent') continue
    const seen = new Set<string>()
    let current: NotifyRow | undefined = descendant
    while (
      current !== undefined &&
      current.origin === 'subagent' &&
      current.parentId !== undefined &&
      !seen.has(current.id)
    ) {
      seen.add(current.id)
      const parentId: string = current.parentId
      indexed.set(parentId, (indexed.get(parentId) ?? 0) + (descendant.running ? 1 : 0))
      current = byId.get(parentId)
    }
  }
  return indexed
}

/**
 * 官方 job 花名册（JobsSnapshot['rows'] 的结构子集：sessionId → 该会话可见的 job 列表）。
 * 只声明消费到的字段（status），避免为此引入官方 client 包的运行时/类型依赖。
 */
export type JobRows = Readonly<Record<string, readonly { readonly status: string }[]>>

/** 未结束后台 job 计数（键缺失 = 空集）。
 * jobRows 缺席（ctx.jobs 未装配）时返回空表 —— 见文件头关于 0.1.7 语义退化的说明。 */
export function indexRunningJobs(jobRows: JobRows | undefined): ReadonlyMap<string, number> {
  const indexed = new Map<string, number>()
  if (jobRows === undefined) return indexed
  for (const [sessionId, jobs] of Object.entries(jobRows)) {
    const open = jobs.filter((job) => OPEN_JOB_STATUSES.has(job.status)).length
    if (open > 0) indexed.set(sessionId, open)
  }
  return indexed
}

/**
 * 把官方列表快照折算为判定输入（投影缺省 = 能力缺席，按「无该事实」处理）。
 * @param status - 官方会话 UI 状态快照（ctx.uiSession.sessionStatus）；缺席时
 * 「完成未读」按 false 处理（降级为只看 running 边沿）。
 * @param jobRows - 官方 job 花名册（ctx.jobs.state 快照的 rows）；0.1.7 起它只覆盖
 * 被观察的会话（见文件头），缺席按空表处理。
 */
export function buildListState(
  snapshot: SessionListState,
  status?: SessionStatusSnapshot,
  jobRows?: JobRows,
): NotifyListState {
  const rows: NotifyRow[] = []
  for (const summary of Object.values(snapshot.byId)) {
    if (summary === undefined) continue
    const projections = summary.projectionValues as NotifyProjections | undefined
    const goal = projections?.goal
    rows.push({
      id: summary.id,
      title: titleOf(summary),
      running: summary.running === true,
      // 0.1.6-alpha.2：行字段 completed 已移除，完成提醒迁到 SessionStatus.completionUnread
      completed: status?.get(summary.id)?.completionUnread === true,
      origin: summary.origin,
      parentId: summary.parentId,
      updatedAt: summary.updatedAt,
      todos: Array.isArray(projections?.todos) ? projections.todos : null,
      inboxPending: inboxPendingOf(projections),
      goalActive: goal?.goal?.phase === 'active',
    })
  }
  return {
    rows,
    runningJobs: indexRunningJobs(jobRows),
    runningDescendants: indexRunningDescendants(rows),
  }
}

/** inbox 投影里排队待处理的条数（形状异常按 0 处理）。 */
function inboxPendingOf(projections: NotifyProjections | undefined): number {
  const inbox = projections?.inbox
  if (inbox === undefined || inbox === null) return 0
  const nextTurn = Array.isArray(inbox['next-turn']) ? inbox['next-turn'].length : 0
  const nextStep = Array.isArray(inbox['next-step']) ? inbox['next-step'].length : 0
  return nextTurn + nextStep
}

/** 该会话当前的待用户交互 kind（无 = null）。 */
export function pendingKindOf(
  pending: ReadonlyMap<string, { kind: string }> | undefined,
  id: string,
): string | null {
  const hit = pending?.get(id)
  return hit === undefined ? null : hit.kind
}

/** todo 进度（用于通知正文）；无 todo 列表 → null。 */
export function todoProgress(
  todos: readonly { status: string }[] | null,
): { done: number; total: number } | null {
  if (todos === null || todos.length === 0) return null
  return { done: todos.filter((todo) => todo.status === 'completed').length, total: todos.length }
}
