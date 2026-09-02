// 桥状态机纯逻辑单测（brief Step 4）：构造 fake list/session 快照源，
// 验证 pendingInteraction / completed / lastAgentError 升沿检测与去重。
// 快照字段为真实 API 形状（调研报告 §2 + 0.1.0-rc.6 类型）：
//  - list 行：SessionSummary 形状（title 为 displayTitle 适配后的标题）
//  - session 快照：ConversationSnapshot 形状（turnEnds: ReadonlyMap, lastAgentError: string | null）
import { describe, it, expect } from 'vitest'
import {
  createBridge,
  type BridgeConfig,
  type BridgeDep,
  type SessionRow,
  type SessionSnapshotView,
} from '../src/client/bridge'

function makeDeps(over: Partial<BridgeDep> = {}) {
  const calls: Array<{ type: string; sessionId?: string; title?: string; body?: string }> = []
  // 行状态：id → 摘要字段（模拟 SessionSummary 子集）
  const rows = new Map<
    string,
    {
      pendingInteraction?: string
      completed?: boolean
      running?: boolean
      origin?: 'subagent'
      parentId?: string
      todos?: SessionRow['todos']
    }
  >()
  // 单会话快照状态：id → 快照字段（模拟 ConversationSnapshot 子集）
  const snaps = new Map<string, { lastAgentError?: string | null }>()
  // B3：记录每次会话快照 getSnapshot 调用的会话 id（惰性验证）
  const sessionCalls: string[] = []
  let subscriber: (() => void) | null = null
  // 宽限计时器替身：pending 数组 + fireAt(i) 手动触发 / cancelAll
  const timers: Array<{ fn: () => void; cancelled: boolean }> = []

  const deps: BridgeDep = {
    list: {
      getSnapshot: () =>
        Array.from(rows.entries()).map(([id, r]): SessionRow => ({
          id,
          title: `会话${id}`,
          running: r.running ?? false,
          pendingInteraction: r.pendingInteraction as SessionRow['pendingInteraction'],
          completed: r.completed,
          parentId: r.parentId,
          origin: r.origin,
          todos: r.todos ?? null,
        })),
      subscribe: (fn) => {
        subscriber = fn
        return () => {
          subscriber = null
        }
      },
    },
    session: (id): { getSnapshot(): SessionSnapshotView } => ({
      getSnapshot: () => {
        sessionCalls.push(id)
        return {
          pending: [],
          turnEnds: new Map(),
          lastAgentError: snaps.get(id)?.lastAgentError ?? null,
        }
      },
    }),
    config: () => ({
      enabled: true,
      approval: true,
      question: true,
      taskDone: true,
      taskFail: true,
      channel: 'shell',
    }),
    notify: (p) => calls.push(p),
    now: () => 0,
    // 文案桩：key 原样返回（{param} 插值由真实 locale 层负责，此处不测文案）
    t: (key: string, params?: Record<string, unknown>) =>
      params === undefined ? key : `${key}:${JSON.stringify(params)}`,
    setTimer: (fn) => {
      const t = { fn, cancelled: false }
      timers.push(t)
      return () => {
        t.cancelled = true
      }
    },
    ...over,
  }
  return {
    deps,
    calls,
    rows,
    snaps,
    sessionCalls,
    timers,
    /** 模拟 list 快照再次发布（状态未变 → 不应重复通知）。 */
    emitChange: () => subscriber?.(),
    /** 手动触发第 i 个未取消的宽限计时器。 */
    fireTimer: (i = 0) => {
      const t = timers.filter((x) => !x.cancelled)[i]
      if (t === undefined) throw new Error('no pending timer')
      t.fn()
    },
  }
}

describe('createBridge', () => {
  it('pendingInteraction 升沿触发 approval 通知', () => {
    const { deps, calls, rows } = makeDeps()
    const bridge = createBridge(deps)
    rows.set('s1', { pendingInteraction: 'approval' })
    bridge.start()
    expect(calls.some((c) => c.type === 'approval' && c.sessionId === 's1')).toBe(true)
    expect(calls.find((c) => c.type === 'approval')?.sessionId).toBe('s1')
  })

  it('question 升沿触发 question 通知', () => {
    const { deps, calls, rows } = makeDeps()
    const bridge = createBridge(deps)
    rows.set('s2', { pendingInteraction: 'question' })
    bridge.start()
    expect(calls.some((c) => c.type === 'question' && c.sessionId === 's2')).toBe(true)
  })

  it('completed 升沿触发 task-done', () => {
    const { deps, calls, rows } = makeDeps()
    const bridge = createBridge(deps)
    rows.set('s3', { completed: true })
    bridge.start()
    expect(calls.some((c) => c.type === 'task-done' && c.sessionId === 's3')).toBe(true)
  })

  // fix round 2：子代理（origin: 'subagent'）完成不代表主任务完成 —— 主代理可能
  // 一次性并行派发多个子代理，任一子代理结束都不应冒充"任务完成"通知。
  it('子代理（origin=subagent）completed 升沿不触发 task-done', () => {
    const { deps, calls, rows } = makeDeps()
    const bridge = createBridge(deps)
    rows.set('sa', { completed: true, origin: 'subagent' })
    bridge.start()
    expect(calls.filter((c) => c.type === 'task-done')).toHaveLength(0)
  })

  it('子代理（origin=subagent）running 下降沿不触发 task-done', () => {
    const { deps, calls, rows, emitChange } = makeDeps()
    const bridge = createBridge(deps)
    rows.set('sb', { running: true, origin: 'subagent' })
    bridge.start()
    expect(calls.filter((c) => c.type === 'task-done')).toHaveLength(0)
    rows.set('sb', { running: false, origin: 'subagent' })
    emitChange()
    expect(calls.filter((c) => c.type === 'task-done')).toHaveLength(0)
  })

  it('fork 子会话（parentId 有、origin 无）仍触发 task-done', () => {
    const { deps, calls, rows } = makeDeps()
    const bridge = createBridge(deps)
    rows.set('sc', { completed: true, parentId: 'sp' })
    bridge.start()
    expect(calls.some((c) => c.type === 'task-done' && c.sessionId === 'sc')).toBe(true)
  })

  it('子代理（origin=subagent）approval 升沿仍触发 approval（仅排除 task-done）', () => {
    const { deps, calls, rows } = makeDeps()
    const bridge = createBridge(deps)
    rows.set('sd', { pendingInteraction: 'approval', origin: 'subagent' })
    bridge.start()
    expect(calls.some((c) => c.type === 'approval' && c.sessionId === 'sd')).toBe(true)
  })

  it('子代理（origin=subagent）失败仍触发 task-fail（仅排除 task-done）', () => {
    const { deps, calls, rows, snaps } = makeDeps()
    const bridge = createBridge(deps)
    rows.set('se', { origin: 'subagent' })
    snaps.set('se', { lastAgentError: 'boom' })
    bridge.start()
    expect(calls.some((c) => c.type === 'task-fail' && c.sessionId === 'se')).toBe(true)
  })

  // bug 修复回归：当前（选中）会话内 AI 答完时 completed 恒为 false（官方只在
  // 非选中会话置位，service.d.ts:49-50），task-done 必须靠 running 下降沿触发。
  it('选中会话：running 下降沿触发 task-done（completed 恒 false 也通知）', () => {
    const { deps, calls, rows, emitChange } = makeDeps()
    const bridge = createBridge(deps)
    rows.set('s5', { running: true })
    bridge.start()
    expect(calls.filter((c) => c.type === 'task-done')).toHaveLength(0)
    // AI 答完：running true→false，completed 从未置位
    rows.set('s5', { running: false })
    emitChange()
    expect(calls.some((c) => c.type === 'task-done' && c.sessionId === 's5')).toBe(true)
    // 下一回合：重新 running → 完成，再次通知（每回合一次）
    rows.set('s5', { running: true })
    emitChange()
    expect(calls.filter((c) => c.type === 'task-done')).toHaveLength(1)
    rows.set('s5', { running: false })
    emitChange()
    expect(calls.filter((c) => c.type === 'task-done')).toHaveLength(2)
  })

  it('基线 pass 不因已 idle 会话误报 task-done（prev.running 未见过）', () => {
    const { deps, calls, rows } = makeDeps()
    const bridge = createBridge(deps)
    // 页面加载时会话已处于 idle（如上次用完的会话）→ 不通知
    rows.set('s6', { running: false })
    bridge.start()
    expect(calls.filter((c) => c.type === 'task-done')).toHaveLength(0)
  })

  it('running 下降沿 + pendingInteraction 挡路：等待审批不误报 task-done', () => {
    const { deps, calls, rows, emitChange } = makeDeps()
    const bridge = createBridge(deps)
    rows.set('s7', { running: true })
    bridge.start()
    // 宿主版本差异：等待审批时若置 idle + pendingInteraction → 只发 approval
    rows.set('s7', { running: false, pendingInteraction: 'approval' })
    emitChange()
    expect(calls.some((c) => c.type === 'approval' && c.sessionId === 's7')).toBe(true)
    expect(calls.some((c) => c.type === 'task-done' && c.sessionId === 's7')).toBe(false)
  })

  it('running 下降沿 + lastAgentError：只发 task-fail 不发 task-done', () => {
    const { deps, calls, rows, snaps, emitChange } = makeDeps()
    const bridge = createBridge(deps)
    rows.set('s8', { running: true })
    snaps.set('s8', { lastAgentError: null })
    bridge.start()
    rows.set('s8', { running: false })
    snaps.set('s8', { lastAgentError: 'boom' })
    emitChange()
    expect(calls.some((c) => c.type === 'task-fail' && c.sessionId === 's8')).toBe(true)
    expect(calls.some((c) => c.type === 'task-done' && c.sessionId === 's8')).toBe(false)
  })

  it('lastAgentError 升沿触发 task-fail', () => {
    const { deps, calls, rows, snaps } = makeDeps()
    const bridge = createBridge(deps)
    rows.set('s4', {})
    snaps.set('s4', { lastAgentError: 'boom' })
    bridge.start()
    expect(calls.some((c) => c.type === 'task-fail' && c.sessionId === 's4')).toBe(true)
  })

  it('enabled=false 时静默', () => {
    const { deps, calls, rows } = makeDeps({
      config: () => ({
        enabled: false,
        approval: true,
        question: true,
        taskDone: true,
        taskFail: true,
        channel: 'shell',
      }),
    })
    const bridge = createBridge(deps)
    rows.set('s1', { pendingInteraction: 'approval' })
    bridge.start()
    expect(calls).toHaveLength(0)
  })

  it('分类型开关：approval=false 抑制 approval，question 仍通知', () => {
    const { deps, calls, rows } = makeDeps({
      config: () => ({
        enabled: true,
        approval: false,
        question: true,
        taskDone: true,
        taskFail: true,
        channel: 'shell',
      }),
    })
    const bridge = createBridge(deps)
    rows.set('s1', { pendingInteraction: 'approval' })
    rows.set('s2', { pendingInteraction: 'question' })
    bridge.start()
    expect(calls.some((c) => c.type === 'approval')).toBe(false)
    expect(calls.some((c) => c.type === 'question' && c.sessionId === 's2')).toBe(true)
  })

  it('状态未变时重复快照不重复通知（升沿去重）', () => {
    const { deps, calls, rows, emitChange } = makeDeps()
    const bridge = createBridge(deps)
    rows.set('s1', { pendingInteraction: 'approval' })
    bridge.start()
    expect(calls.filter((c) => c.sessionId === 's1')).toHaveLength(1)
    // 同一状态再次发布（如无关字段变化导致的重通知）→ 无新通知
    emitChange()
    expect(calls.filter((c) => c.sessionId === 's1')).toHaveLength(1)
    // 状态变化（升沿消失再出现）→ 新通知
    rows.set('s1', {})
    emitChange()
    rows.set('s1', { pendingInteraction: 'approval' })
    emitChange()
    expect(calls.filter((c) => c.type === 'approval' && c.sessionId === 's1')).toHaveLength(2)
  })

  it('_reset 清空缓存后同一升沿可再次通知', () => {
    const { deps, calls, rows, emitChange } = makeDeps()
    const bridge = createBridge(deps)
    rows.set('s1', { pendingInteraction: 'approval' })
    bridge.start()
    expect(calls.filter((c) => c.type === 'approval')).toHaveLength(1)
    bridge._reset()
    emitChange()
    expect(calls.filter((c) => c.type === 'approval')).toHaveLength(2)
  })

  // fix round 1（review Finding，Important）：启动基线 pass 不得绕过配置开关 ——
  // config 未就绪（null）时基线 pass 必须静默；config 就绪后的新升沿按配置正常通知。
  it('config 未就绪（null）时基线 pass 不产生任何通知', () => {
    const { deps, calls, rows, snaps } = makeDeps({ config: () => null })
    const bridge = createBridge(deps)
    rows.set('s1', { pendingInteraction: 'approval' })
    rows.set('s2', { completed: true })
    rows.set('s3', {})
    snaps.set('s3', { lastAgentError: 'boom' })
    bridge.start()
    expect(calls).toHaveLength(0)
  })

  it('config 从 null 就绪后，新升沿按配置正常通知（静默基线不卡死桥）', () => {
    let current: BridgeConfig | null = null
    const { deps, calls, rows, emitChange } = makeDeps({ config: () => current })
    const bridge = createBridge(deps)
    rows.set('s1', { pendingInteraction: 'approval' })
    bridge.start()
    expect(calls).toHaveLength(0)
    // config 就绪（全开）：状态未变 → 不重复通知（基线已记录状态，升沿去重）
    current = {
      enabled: true,
      approval: true,
      question: true,
      taskDone: true,
      taskFail: true,
      channel: 'shell',
    }
    emitChange()
    expect(calls).toHaveLength(0)
    // 新升沿（approval 消失再出现）→ 按配置正常通知
    rows.set('s1', {})
    emitChange()
    rows.set('s1', { pendingInteraction: 'approval' })
    emitChange()
    expect(calls.filter((c) => c.type === 'approval' && c.sessionId === 's1')).toHaveLength(1)
  })

  it('summary 三字段未变化时列表重发布不读会话快照（B3 惰性）', () => {
    const { deps, rows, sessionCalls, emitChange } = makeDeps()
    const bridge = createBridge(deps)
    rows.set('s1', { running: true })
    bridge.start()
    // 基线 pass：读一次
    expect(sessionCalls).toEqual(['s1'])
    // 状态未变的重发布：不读快照
    emitChange()
    expect(sessionCalls).toEqual(['s1'])
    // running 下降沿（字段变化）：重新读取
    rows.set('s1', { running: false })
    emitChange()
    expect(sessionCalls).toEqual(['s1', 's1'])
  })

  it('通知文案经 deps.t 本地化（notif.* key + {title} 插值）', () => {
    const { deps, calls, rows } = makeDeps({
      t: (key, params) => `${key}|${params?.title ?? ''}`,
    })
    const bridge = createBridge(deps)
    rows.set('s1', { pendingInteraction: 'question' })
    bridge.start()
    const q = calls.find((c) => c.type === 'question')
    expect(q?.title).toBe('notif.questionTitle|')
    expect(q?.body).toBe('notif.questionBody|会话s1')
  })

  // ---- todo 感知：完成时 todo 未关 → 抑制 task-done（用户反馈修复）----
  const todo = (
    content: string,
    status: 'pending' | 'in_progress' | 'completed' = 'completed',
  ) => ({
    content,
    status,
  })

  it('todo 未完成（pending 存在）时 completed 升沿抑制 task-done', () => {
    const { deps, calls, rows } = makeDeps()
    const bridge = createBridge(deps)
    rows.set('s1', {
      completed: true,
      todos: [todo('修复登录', 'completed'), todo('写测试', 'pending')],
    })
    bridge.start()
    expect(calls.filter((c) => c.type === 'task-done')).toHaveLength(0)
  })

  it('todo 全部完成时正常 task-done', () => {
    const { deps, calls, rows } = makeDeps()
    const bridge = createBridge(deps)
    rows.set('s1', { completed: true, todos: [todo('修复登录'), todo('写测试')] })
    bridge.start()
    expect(calls.some((c) => c.type === 'task-done' && c.sessionId === 's1')).toBe(true)
  })

  it('todo 未完成时 running 下降沿也抑制 task-done', () => {
    const { deps, calls, rows, emitChange } = makeDeps()
    const bridge = createBridge(deps)
    rows.set('s1', { running: true, todos: [todo('修复登录', 'in_progress')] })
    bridge.start()
    rows.set('s1', { running: false, todos: [todo('修复登录', 'in_progress')] })
    emitChange()
    expect(calls.filter((c) => c.type === 'task-done')).toHaveLength(0)
  })

  it('无 todo 列表（空/缺省）维持原行为（不抑制）', () => {
    const { deps, calls, rows } = makeDeps()
    const bridge = createBridge(deps)
    rows.set('s1', { completed: true, todos: null })
    bridge.start()
    expect(calls.some((c) => c.type === 'task-done' && c.sessionId === 's1')).toBe(true)
    const { deps: d2, calls: c2, rows: r2 } = makeDeps()
    const b2 = createBridge(d2)
    r2.set('s2', { completed: true })
    b2.start()
    expect(c2.some((c) => c.type === 'task-done' && c.sessionId === 's2')).toBe(true)
  })

  it('todo 未完成时子代理（origin=subagent）仍不通知（双条件叠加）', () => {
    const { deps, calls, rows } = makeDeps()
    const bridge = createBridge(deps)
    rows.set('sa', { completed: true, origin: 'subagent', todos: [todo('干活', 'pending')] })
    bridge.start()
    expect(calls.filter((c) => c.type === 'task-done')).toHaveLength(0)
  })

  it('抑制期间 todo 更新为全完成 → 立即补发正常 task-done', () => {
    const { deps, calls, rows, emitChange } = makeDeps()
    const bridge = createBridge(deps)
    rows.set('s1', { running: true, todos: [todo('修复登录', 'pending')] })
    bridge.start()
    rows.set('s1', { running: false, todos: [todo('修复登录', 'pending')] })
    emitChange()
    expect(calls.filter((c) => c.type === 'task-done')).toHaveLength(0)
    // DeepSeek 补写 todo：全完成
    rows.set('s1', { running: false, todos: [todo('修复登录', 'completed')] })
    emitChange()
    expect(calls.some((c) => c.type === 'task-done' && c.sessionId === 's1')).toBe(true)
  })

  it('抑制期间会话重新 running → 清除抑制，下次真完成再判', () => {
    const { deps, calls, rows, emitChange } = makeDeps()
    const bridge = createBridge(deps)
    rows.set('s1', { running: true, todos: [todo('修复登录', 'pending')] })
    bridge.start()
    rows.set('s1', { running: false, todos: [todo('修复登录', 'pending')] })
    emitChange()
    expect(calls.filter((c) => c.type === 'task-done')).toHaveLength(0)
    // 新一轮工作开始：running 重新为 true
    rows.set('s1', { running: true, todos: [todo('修复登录', 'pending')] })
    emitChange()
    expect(calls.filter((c) => c.type === 'task-done')).toHaveLength(0)
    // 新一轮完成且 todo 仍开着 → 重新抑制（不通知）；todo 全完成 → 通知
    rows.set('s1', { running: false, todos: [todo('修复登录', 'completed')] })
    emitChange()
    expect(calls.some((c) => c.type === 'task-done' && c.sessionId === 's1')).toBe(true)
  })

  it('宽限到期 todo 仍未关且 idle → 降级提醒（正文含剩余计数）', () => {
    const { deps, calls, rows, emitChange, timers, fireTimer } = makeDeps()
    const bridge = createBridge(deps)
    rows.set('s1', { running: true, todos: [todo('A', 'pending'), todo('B', 'completed')] })
    bridge.start()
    rows.set('s1', { running: false, todos: [todo('A', 'pending'), todo('B', 'completed')] })
    emitChange()
    expect(calls.filter((c) => c.type === 'task-done')).toHaveLength(0)
    expect(timers.length).toBe(1)
    fireTimer()
    const done = calls.filter((c) => c.type === 'task-done')
    expect(done).toHaveLength(1)
    expect(done[0].body).toContain('"count":"1"')
  })

  it('宽限到期 todo 已全完成 → 正常补发 task-done', () => {
    const { deps, calls, rows, emitChange, fireTimer } = makeDeps()
    const bridge = createBridge(deps)
    rows.set('s1', { running: true, todos: [todo('A', 'pending')] })
    bridge.start()
    rows.set('s1', { running: false, todos: [todo('A', 'pending')] })
    emitChange()
    // 宽限期间 todo 补全（但未触发 list 变化？模拟直接到期）
    rows.set('s1', { running: false, todos: [todo('A', 'completed')] })
    fireTimer()
    const done = calls.filter((c) => c.type === 'task-done')
    expect(done).toHaveLength(1)
    expect(done[0].body).toContain('notif.taskDoneBody')
  })

  it('宽限到期会话仍 running → 保留抑制不通知，并重排宽限（二次到期再判）', () => {
    const { deps, calls, rows, emitChange, timers, fireTimer } = makeDeps()
    const bridge = createBridge(deps)
    rows.set('s1', { running: true, todos: [todo('A', 'pending')] })
    bridge.start()
    rows.set('s1', { running: false, todos: [todo('A', 'pending')] })
    emitChange()
    expect(timers.length).toBe(1)
    // 新一轮又开始了（list 发布），宽限到期：running → 保留抑制并重排
    rows.set('s1', { running: true, todos: [todo('A', 'pending')] })
    fireTimer()
    expect(calls.filter((c) => c.type === 'task-done')).toHaveLength(0)
    expect(timers.length).toBe(2)
    // 第二次宽限到期：本轮完成（idle）且 todo 仍未关 → 降级提醒
    rows.set('s1', { running: false, todos: [todo('A', 'pending')] })
    fireTimer(1)
    const done = calls.filter((c) => c.type === 'task-done')
    expect(done).toHaveLength(1)
    expect(done[0].body).toContain('"count":"1"')
  })

  it('_reset 清空抑制状态与宽限计时器', () => {
    const { deps, calls, rows, emitChange, timers } = makeDeps()
    const bridge = createBridge(deps)
    rows.set('s1', { running: true, todos: [todo('A', 'pending')] })
    bridge.start()
    rows.set('s1', { running: false, todos: [todo('A', 'pending')] })
    emitChange()
    expect(timers.length).toBe(1)
    bridge._reset()
    expect(timers[0].cancelled).toBe(true)
    // 清理后重新 start：已完成会话不通知（seen 清空，基线 pass）
    rows.set('s1', { running: false, todos: [todo('A', 'pending')] })
    bridge.start()
    expect(calls.filter((c) => c.type === 'task-done')).toHaveLength(0)
  })
})
