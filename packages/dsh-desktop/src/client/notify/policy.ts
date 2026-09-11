// 通知桥判定层：把「一次列表快照 + 事件」折算成动作（纯函数状态机，无 IO、无全局时钟）。
//
// 判定语义（与 design 文档 §4.1 一致）：
//  - busy（会话仍在干活）= running | 运行中的子代理后代 | 未结束后台 job | inbox 有待处理 | goal 处于 active；
//  - 只有「静默边沿」（running 真→假 / completed 假→真）且 !busy 才是候选完成；
//  - 纪元（epoch）由 api-session/activity 打开（host 仅对真人 user 消息发），发出 task-done 即关闭：
//    纯机器回流（子代理 settle 唤醒的新回合）不会产生第二条通知；
//  - 等待用户交互（pending）与失败（error）各自成通知，不夹带 task-done；
//  - 抑制兜底：busy 持续且家族（自身 + 后代）MAX_HOLD_MS 内无任何 updatedAt 前进 → 发一条降级通知（每纪元一次）；
//  - waitForSubagents === false（对照开关）退化为「只看 running」且不做纪元门控。
import { MAX_HOLD_MS, SETTLE_MS } from './constants'
import { pendingKindOf, type NotifyListState, type NotifyRow } from './signals'

/** 通知配置快照（来源 DesktopConfig.notifications）。 */
export interface NotifyConfig {
  enabled: boolean
  approval: boolean
  question: boolean
  taskDone: boolean
  taskFail: boolean
  /** true（默认）= 等运行中的子代理/jobs/队列结束后再提醒；false = 旧行为对照。 */
  waitForSubagents: boolean
}

/** 判定输出动作（emit 由 bridge 负责翻译文案与调壳桥；schedule 由 bridge 落实为计时器）。 */
export type PolicyAction =
  | {
      kind: 'emit'
      type: 'approval' | 'question' | 'task-done' | 'task-fail'
      sessionId: string
      reason: string
    }
  | { kind: 'schedule'; sessionId: string; delayMs: number; token: 'settle' | 'hold' }

export type PolicyEvent =
  { kind: 'list' } | { kind: 'edge'; sessionId: string } | { kind: 'activity'; sessionId: string }

export interface PolicyInput {
  state: NotifyListState
  /** 待用户交互（官方 ctx.uiSession.pendingInteractions 快照）。 */
  pending: ReadonlyMap<string, { kind: string }>
  /** null = 配置未加载（保守语义：静默，但不丢状态）。 */
  config: NotifyConfig | null
  /** 每个会话尚未播报的失败消息（api-session/error 与 session 快照合成的结果）。 */
  lastError: ReadonlyMap<string, string>
  /**
   * 是否具备官方「真人消息」通道（ctx.remote 的 api-session/activity）。
   * false（降级部署）= 用本地 idle→running 边沿兜底开纪元，否则该部署将永远不通知。
   */
  hasActivitySource: boolean
  now: number
  events: readonly PolicyEvent[]
}

/** 每会话判定状态（跨 step 保留）。 */
interface SessionState {
  running?: boolean
  completed?: boolean
  pendingKind?: string | null
  error?: string | null
  errorAnnounced?: boolean
  /** 真人消息开启的工作纪元；已通知后关闭。 */
  epochOpen?: boolean
  notified?: boolean
  /** 抑制起点（undefined = 未抑制）。 */
  suppressedSince?: number
  /** 家族（自身 + 子代理后代）最近一次 updatedAt 前进的时间。 */
  lastActivityAt?: number
  lastFamilyUpdatedAt?: number
  stuckNotified?: boolean
}

function isBusy(
  row: NotifyRow,
  state: NotifyListState,
  waitForSubagents: boolean,
): { busy: boolean; descendants: number; jobs: number } {
  const descendants = state.runningDescendants.get(row.id) ?? 0
  const jobs = state.runningJobs.get(row.id) ?? 0
  if (!waitForSubagents) return { busy: row.running, descendants, jobs }
  return {
    busy: row.running || descendants > 0 || jobs > 0 || row.inboxPending > 0 || row.goalActive,
    descendants,
    jobs,
  }
}

/** 自身 + 全部子代理后代的 updatedAt 最大值（用于「家族是否还在动」判断）。 */
function familyUpdatedAt(root: NotifyRow, byId: ReadonlyMap<string, NotifyRow>): number {
  let max = root.updatedAt
  const queue: string[] = [root.id]
  const seen = new Set<string>([root.id])
  while (queue.length > 0) {
    const parentId = queue.shift() as string
    for (const candidate of byId.values()) {
      if (candidate.parentId !== parentId || candidate.origin !== 'subagent') continue
      if (seen.has(candidate.id)) continue
      seen.add(candidate.id)
      if (candidate.updatedAt > max) max = candidate.updatedAt
      queue.push(candidate.id)
    }
  }
  return max
}

export function createPolicy(): { step(input: PolicyInput): PolicyAction[]; reset(): void } {
  const seen = new Map<string, SessionState>()
  const stateOf = (id: string): SessionState => {
    let st = seen.get(id)
    if (st === undefined) {
      st = {}
      seen.set(id, st)
    }
    return st
  }

  function step(input: PolicyInput): PolicyAction[] {
    const actions: PolicyAction[] = []
    const byId = new Map<string, NotifyRow>()
    for (const row of input.state.rows) byId.set(row.id, row)

    // 会话已消失：清掉状态（避免陈旧纪元复活）
    for (const id of [...seen.keys()]) if (!byId.has(id)) seen.delete(id)

    // 纪元：真人消息到达 → 打开
    const targets = new Set<string>(byId.keys())
    for (const event of input.events) {
      if (event.kind === 'activity') {
        const st = stateOf(event.sessionId)
        st.epochOpen = true
        st.notified = false
        st.stuckNotified = false
      } else if (event.kind === 'edge') {
        targets.add(event.sessionId)
      }
    }

    const config = input.config
    const gated = config === null || !config.enabled
    const waitForSubagents = config?.waitForSubagents !== false
    const canEmit = (
      type: PolicyAction extends never
        ? never
        : 'approval' | 'question' | 'task-done' | 'task-fail',
    ): boolean => {
      if (gated) return false
      const c = config as NotifyConfig
      if (type === 'approval') return c.approval
      if (type === 'question') return c.question
      if (type === 'task-done') return c.taskDone
      return c.taskFail
    }

    for (const id of targets) {
      const row = byId.get(id)
      if (row === undefined) continue
      const st = stateOf(id)
      const prevRunning = st.running
      const prevCompleted = st.completed
      const firstObservation = prevRunning === undefined && prevCompleted === undefined

      st.running = row.running
      st.completed = row.completed
      // 基线兜底：插件中途加载时，首次看到会话在跑也视为「有纪元在进行」
      if (firstObservation && row.running) st.epochOpen = true
      // 降级兜底：没有 api-session/activity 通道时，本地 idle→running 边沿即开纪元
      if (!input.hasActivitySource && prevRunning === false && row.running === true) {
        st.epochOpen = true
        st.notified = false
        st.stuckNotified = false
      }

      // 失败：新的错误消息才播报一次；失败优先于完成
      const error = input.lastError.get(id) ?? null
      if (error !== st.error) {
        st.error = error
        st.errorAnnounced = false
      }
      // 未清除的失败会持续压制「任务完成」（与旧实现 !lastError 语义一致），直到错误消息消失
      if (error !== null) {
        if (st.errorAnnounced !== true) {
          st.errorAnnounced = true
          if (canEmit('task-fail')) {
            actions.push({ kind: 'emit', type: 'task-fail', sessionId: id, reason: 'error' })
          }
        }
        continue
      }

      // 待用户交互：kind 升起（或换 kind）时播报一次
      const kind = pendingKindOf(input.pending, id)
      if (kind !== null && kind !== (st.pendingKind ?? null)) {
        const type = kind === 'approval' ? 'approval' : 'question'
        if (canEmit(type)) {
          actions.push({ kind: 'emit', type, sessionId: id, reason: `pending:${kind}` })
        }
      }
      st.pendingKind = kind

      // 子代理会话自身不参与「任务完成」
      if (row.origin === 'subagent') continue

      // 等待用户交互期间不算完成，也不保持抑制
      if (kind !== null) {
        st.suppressedSince = undefined
        continue
      }

      const edge =
        (prevRunning === true && row.running === false) ||
        (prevCompleted === false && row.completed === true)
      const { busy } = isBusy(row, input.state, waitForSubagents)

      if (busy) {
        const newly = st.suppressedSince === undefined
        if (newly) {
          st.suppressedSince = input.now
          st.lastActivityAt = input.now
          st.lastFamilyUpdatedAt = familyUpdatedAt(row, byId)
        }
        actions.push({ kind: 'schedule', sessionId: id, delayMs: SETTLE_MS, token: 'settle' })
        if (newly) {
          actions.push({ kind: 'schedule', sessionId: id, delayMs: MAX_HOLD_MS, token: 'hold' })
        }
        // 兜底：仍 busy 且本会话已 idle、家族长时间无前进 → 降级提醒（每纪元一次）
        const family = familyUpdatedAt(row, byId)
        if (family > (st.lastFamilyUpdatedAt ?? -Infinity)) {
          st.lastFamilyUpdatedAt = family
          st.lastActivityAt = input.now
        }
        const held = input.now - (st.lastActivityAt ?? input.now)
        if (
          row.running === false &&
          held >= MAX_HOLD_MS &&
          st.stuckNotified !== true &&
          st.epochOpen === true &&
          st.notified !== true
        ) {
          st.stuckNotified = true
          if (canEmit('task-done')) {
            actions.push({ kind: 'emit', type: 'task-done', sessionId: id, reason: 'stuck' })
          }
        }
        continue
      }

      // 静默：边沿或抑制复查放行
      const wasSuppressed = st.suppressedSince !== undefined
      if (!edge && !wasSuppressed) continue
      st.suppressedSince = undefined
      if (waitForSubagents && st.epochOpen !== true) continue
      if (st.notified !== true) {
        st.notified = true
        st.epochOpen = false
        if (canEmit('task-done')) {
          actions.push({
            kind: 'emit',
            type: 'task-done',
            sessionId: id,
            reason: edge ? 'quiet' : 'recheck',
          })
        }
      }
    }

    return actions
  }

  return {
    step,
    reset(): void {
      seen.clear()
    },
  }
}
