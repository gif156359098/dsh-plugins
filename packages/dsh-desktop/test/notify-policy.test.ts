import { describe, it, expect } from 'vitest'
import {
  createPolicy,
  type NotifyConfig,
  type PolicyAction,
  type PolicyInput,
} from '../src/client/notify/policy'
import {
  indexRunningDescendants,
  type NotifyListState,
  type NotifyRow,
} from '../src/client/notify/signals'
import { MAX_HOLD_MS, SETTLE_MS } from '../src/client/notify/constants'

const cfg = (over: Partial<NotifyConfig> = {}): NotifyConfig => ({
  enabled: true,
  approval: true,
  question: true,
  taskDone: true,
  taskFail: true,
  waitForSubagents: true,
  ...over,
})

interface Spec {
  id: string
  running?: boolean
  completed?: boolean
  sub?: boolean
  parent?: string
  todos?: NotifyRow['todos']
  inbox?: number
  goal?: boolean
  updatedAt?: number
}

const DONE = [{ content: '收尾', status: 'completed' as const }]

function listOf(specs: Spec[], jobs: Record<string, number> = {}): NotifyListState {
  const rows: NotifyRow[] = specs.map((s) => ({
    id: s.id,
    title: `会话${s.id}`,
    running: s.running ?? false,
    completed: s.completed ?? false,
    origin: s.sub === true ? 'subagent' : undefined,
    parentId: s.parent,
    updatedAt: s.updatedAt ?? 0,
    todos: s.todos ?? null,
    inboxPending: s.inbox ?? 0,
    goalActive: s.goal === true,
  }))
  return {
    rows,
    runningJobs: new Map(Object.entries(jobs)),
    runningDescendants: indexRunningDescendants(rows),
  }
}

function harness(config: NotifyConfig | null = cfg(), hasActivitySource = true) {
  const policy = createPolicy()
  const actions: PolicyAction[] = []
  let now = 0
  const step = (state: NotifyListState, over: Partial<PolicyInput> = {}) => {
    const out = policy.step({
      state,
      pending: new Map(),
      config,
      lastError: new Map(),
      hasActivitySource,
      now,
      events: [{ kind: 'list' }],
      ...over,
    })
    actions.push(...out)
    return out
  }
  return {
    step,
    actions,
    setNow: (value: number) => {
      now = value
    },
    emits: (type?: string) =>
      actions.filter((a) => a.kind === 'emit' && (type === undefined || a.type === type)),
    schedules: (token?: 'settle' | 'hold') =>
      actions.filter((a) => a.kind === 'schedule' && (token === undefined || a.token === token)),
  }
}

describe('policy：重复通知回归（本次 bug）', () => {
  it('最后一项 todo 完成后 3 个核验子代理依次回流 → 只发 1 条 task-done', () => {
    // 旧实现（bridge.ts:247-266）在同一输入下会发 3 条：每个子代理 settle 唤醒的回合结束都满足
    // 「running 下降沿 + todo 全 completed」。
    const h = harness()
    const round = (mainRunning: boolean, running: Record<string, boolean>) =>
      listOf([
        { id: 'main', running: mainRunning, todos: DONE },
        { id: 'c1', sub: true, parent: 'main', running: running.c1 ?? false },
        { id: 'c2', sub: true, parent: 'main', running: running.c2 ?? false },
        { id: 'c3', sub: true, parent: 'main', running: running.c3 ?? false },
      ])
    // 真人消息开纪元；main 在工作，3 个核验子代理在跑
    h.step(round(true, { c1: true, c2: true, c3: true }), {
      events: [{ kind: 'activity', sessionId: 'main' }],
    })
    // 父回合结束（子代理仍跑）→ 抑制
    h.step(round(false, { c1: true, c2: true, c3: true }))
    expect(h.emits('task-done')).toHaveLength(0)
    // c1 结束 → 父被唤醒再结束（c2/c3 仍在跑）
    h.step(round(true, { c2: true, c3: true }))
    h.step(round(false, { c2: true, c3: true }))
    // c2 结束 → 同上
    h.step(round(true, { c3: true }))
    h.step(round(false, { c3: true }))
    expect(h.emits('task-done')).toHaveLength(0)
    // c3 结束 → 父最后一轮结束 → 放行（恰好一条）
    h.step(round(true, {}))
    h.step(round(false, {}))
    const done = h.emits('task-done')
    expect(done).toHaveLength(1)
    expect(done[0]).toMatchObject({ sessionId: 'main', reason: 'quiet' })
  })

  it('纪元已关：纯机器回流（无真人消息）不再产生通知', () => {
    const h = harness()
    const rows = (mainRunning: boolean, child: boolean) =>
      listOf([
        { id: 'main', running: mainRunning, todos: DONE },
        { id: 'c1', sub: true, parent: 'main', running: child },
      ])
    h.step(rows(true, true), { events: [{ kind: 'activity', sessionId: 'main' }] })
    h.step(rows(true, false))
    h.step(rows(false, false))
    expect(h.emits('task-done')).toHaveLength(1)
    // 又一次机器回流：子代理结束唤醒的新回合
    h.step(rows(true, false))
    h.step(rows(false, false))
    expect(h.emits('task-done')).toHaveLength(1)
  })

  it('第二次真人消息开启新纪元 → 再发 1 条', () => {
    const h = harness()
    const rows = (running: boolean) => listOf([{ id: 's1', running, todos: DONE }])
    h.step(rows(true), { events: [{ kind: 'activity', sessionId: 's1' }] })
    h.step(rows(false))
    h.step(rows(true))
    h.step(rows(false))
    expect(h.emits('task-done')).toHaveLength(1)
    h.step(rows(true), { events: [{ kind: 'activity', sessionId: 's1' }] })
    h.step(rows(false))
    expect(h.emits('task-done')).toHaveLength(2)
  })

  it('降级路径（无 activity 通道）：本地 idle→running 边沿也能开纪元', () => {
    const h = harness(cfg(), false)
    const rows = (running: boolean) => listOf([{ id: 's1', running, todos: DONE }])
    h.step(rows(true))
    h.step(rows(false))
    expect(h.emits('task-done')).toHaveLength(1)
  })
})

describe('policy：待用户交互与失败', () => {
  it('approval 升起发 1 条且不夹带 task-done；重复 step 不重发', () => {
    const h = harness()
    const state = listOf([{ id: 's1', running: true, todos: DONE }])
    const pending = new Map([['s1', { kind: 'approval' }]])
    h.step(state, { pending })
    h.step(state, { pending })
    expect(h.emits('approval')).toHaveLength(1)
    // 等待交互期间回合结束也不算完成
    h.step(listOf([{ id: 's1', todos: DONE }]), { pending })
    expect(h.emits('task-done')).toHaveLength(0)
  })

  it('question 与 plan-review（映射为 question）各发 1 条', () => {
    const h = harness()
    const state = listOf([{ id: 's1', running: true }])
    h.step(state, { pending: new Map([['s1', { kind: 'question' }]]) })
    h.step(state, { pending: new Map([['s1', { kind: 'plan-review' }]]) })
    const q = h.emits('question')
    expect(q).toHaveLength(2)
    expect(q[0]).toMatchObject({ reason: 'pending:question' })
    expect(q[1]).toMatchObject({ reason: 'pending:plan-review' })
  })

  it('失败只发 task-fail，且同一错误不重复', () => {
    const h = harness()
    const running = listOf([{ id: 's1', running: true }])
    const idle = listOf([{ id: 's1' }])
    const lastError = new Map([['s1', 'boom']])
    h.step(running, { lastError })
    h.step(idle, { lastError })
    h.step(idle, { lastError })
    expect(h.emits('task-fail')).toHaveLength(1)
    expect(h.emits('task-done')).toHaveLength(0)
  })

  it('错误清除后恢复正常判定', () => {
    const h = harness()
    const rows = (running: boolean) => listOf([{ id: 's1', running }])
    h.step(rows(true), { events: [{ kind: 'activity', sessionId: 's1' }] })
    h.step(rows(false), { lastError: new Map([['s1', 'boom']]) })
    expect(h.emits('task-fail')).toHaveLength(1)
    h.step(rows(true))
    h.step(rows(false), { lastError: new Map() })
    expect(h.emits('task-done')).toHaveLength(1)
  })
})

describe('policy：busy 的四个扩展信号', () => {
  const epoch = (h: ReturnType<typeof harness>, state: NotifyListState) =>
    h.step(state, { events: [{ kind: 'activity', sessionId: 'main' }] })

  it('goal active 抑制，goal 结束复查放行', () => {
    const h = harness()
    epoch(h, listOf([{ id: 'main', running: true, goal: true }]))
    h.step(listOf([{ id: 'main', goal: true }]))
    expect(h.emits('task-done')).toHaveLength(0)
    h.step(listOf([{ id: 'main' }]))
    const done = h.emits('task-done')
    expect(done).toHaveLength(1)
    expect(done[0]).toMatchObject({ reason: 'recheck' })
  })

  it('inbox 待处理抑制，清空后放行', () => {
    const h = harness()
    epoch(h, listOf([{ id: 'main', running: true, inbox: 2 }]))
    h.step(listOf([{ id: 'main', inbox: 2 }]))
    expect(h.emits('task-done')).toHaveLength(0)
    h.step(listOf([{ id: 'main' }]))
    expect(h.emits('task-done')).toHaveLength(1)
  })

  it('运行中的后台 job 抑制', () => {
    const h = harness()
    epoch(h, listOf([{ id: 'main', running: true }], { main: 1 }))
    h.step(listOf([{ id: 'main' }], { main: 1 }))
    expect(h.emits('task-done')).toHaveLength(0)
    h.step(listOf([{ id: 'main' }]))
    expect(h.emits('task-done')).toHaveLength(1)
  })

  it('waitForSubagents=false（对照开关）退化为只看 running', () => {
    const h = harness(cfg({ waitForSubagents: false }))
    const rows = (mainRunning: boolean) =>
      listOf([
        { id: 'main', running: mainRunning, todos: DONE },
        { id: 'c1', sub: true, parent: 'main', running: true },
      ])
    h.step(rows(true))
    h.step(rows(false))
    expect(h.emits('task-done')).toHaveLength(1)
  })
})

describe('policy：子代理会话与基线', () => {
  it('子代理自身不发 task-done，但 approval / task-fail 照发', () => {
    const h = harness()
    const running = listOf([{ id: 'c1', sub: true, parent: 'main', running: true }])
    const idle = listOf([{ id: 'c1', sub: true, parent: 'main' }])
    h.step(running, { events: [{ kind: 'activity', sessionId: 'c1' }] })
    h.step(idle, { events: [{ kind: 'activity', sessionId: 'c1' }] })
    expect(h.emits('task-done')).toHaveLength(0)
    h.step(running, { pending: new Map([['c1', { kind: 'approval' }]]) })
    expect(h.emits('approval')).toHaveLength(1)
    h.step(running, { lastError: new Map([['c1', 'boom']]) })
    expect(h.emits('task-fail')).toHaveLength(1)
  })

  it('fork 子会话（有 parentId 无 origin）仍触发 task-done', () => {
    const h = harness()
    h.step(listOf([{ id: 'f1', parent: 'main', running: true }]), {
      events: [{ kind: 'activity', sessionId: 'f1' }],
    })
    h.step(listOf([{ id: 'f1', parent: 'main' }]))
    expect(h.emits('task-done')).toHaveLength(1)
  })

  it('首次观察即 idle 的会话不误报；running 下降沿才候选', () => {
    const h = harness()
    h.step(listOf([{ id: 's1', todos: DONE }]))
    h.step(listOf([{ id: 's1', todos: DONE }]))
    expect(h.emits('task-done')).toHaveLength(0)
  })

  it('completed 假→真（非选中会话的官方 done 位）配合纪元同样只发 1 条', () => {
    const h = harness()
    h.step(listOf([{ id: 's1', running: true }]), {
      events: [{ kind: 'activity', sessionId: 's1' }],
    })
    h.step(listOf([{ id: 's1', completed: true }]))
    h.step(listOf([{ id: 's1', completed: true }]))
    expect(h.emits('task-done')).toHaveLength(1)
  })
})

describe('policy：抑制兜底（stuck）', () => {
  it('家族长时间无前进 → 发 1 条降级通知，每纪元仅一次', () => {
    const h = harness()
    const rows = (updatedAt: number) =>
      listOf([
        { id: 'main', todos: DONE },
        { id: 'c1', sub: true, parent: 'main', running: true, updatedAt },
      ])
    h.step(
      listOf([
        { id: 'main', running: true, todos: DONE },
        { id: 'c1', sub: true, parent: 'main', running: true },
      ]),
      {
        events: [{ kind: 'activity', sessionId: 'main' }],
      },
    )
    h.step(rows(100))
    expect(h.emits('task-done')).toHaveLength(0)
    h.setNow(MAX_HOLD_MS + 1)
    h.step(rows(100))
    const done = h.emits('task-done')
    expect(done).toHaveLength(1)
    expect(done[0]).toMatchObject({ reason: 'stuck' })
    h.step(rows(100))
    expect(h.emits('task-done')).toHaveLength(1)
  })

  it('家族仍在前进（子代理有事件写入）→ 不误判 stuck', () => {
    const h = harness()
    const rows = (updatedAt: number) =>
      listOf([
        { id: 'main', todos: DONE },
        { id: 'c1', sub: true, parent: 'main', running: true, updatedAt },
      ])
    h.step(
      listOf([
        { id: 'main', running: true, todos: DONE },
        { id: 'c1', sub: true, parent: 'main', running: true },
      ]),
      {
        events: [{ kind: 'activity', sessionId: 'main' }],
      },
    )
    h.step(rows(100))
    h.setNow(MAX_HOLD_MS + 1)
    h.step(rows(999))
    expect(h.emits('task-done')).toHaveLength(0)
  })
})

describe('policy：配置门控与调度', () => {
  it('config=null / enabled=false → 全静默', () => {
    for (const config of [null, cfg({ enabled: false })]) {
      const h = harness(config)
      h.step(listOf([{ id: 's1', running: true }]), {
        events: [{ kind: 'activity', sessionId: 's1' }],
      })
      h.step(listOf([{ id: 's1' }]), { pending: new Map([['s1', { kind: 'approval' }]]) })
      expect(h.emits()).toHaveLength(0)
    }
  })

  it('单项开关关闭只影响该类型', () => {
    const h = harness(cfg({ taskDone: false }))
    h.step(listOf([{ id: 's1', running: true }]), {
      events: [{ kind: 'activity', sessionId: 's1' }],
    })
    h.step(listOf([{ id: 's1' }]))
    expect(h.emits('task-done')).toHaveLength(0)
    h.step(listOf([{ id: 's1' }]), { pending: new Map([['s1', { kind: 'approval' }]]) })
    expect(h.emits('approval')).toHaveLength(1)
  })

  it('抑制时安排 settle（每次）+ hold（仅首次）', () => {
    const h = harness()
    const rows = listOf([
      { id: 'main', todos: DONE },
      { id: 'c1', sub: true, parent: 'main', running: true },
    ])
    h.step(
      listOf([
        { id: 'main', running: true, todos: DONE },
        { id: 'c1', sub: true, parent: 'main', running: true },
      ]),
      {
        events: [{ kind: 'activity', sessionId: 'main' }],
      },
    )
    const settlesBefore = h.schedules('settle').length
    const holdsBefore = h.schedules('hold').length
    expect(holdsBefore).toBe(1) // 首次抑制即安排 hold
    h.step(rows)
    h.step(rows)
    expect(h.schedules('settle').length).toBe(settlesBefore + 2)
    expect(h.schedules('hold').length).toBe(holdsBefore) // hold 仅在首次抑制时安排
    expect(h.schedules('settle').at(-1)).toMatchObject({ delayMs: SETTLE_MS, sessionId: 'main' })
    expect(h.schedules('hold').at(-1)).toMatchObject({ delayMs: MAX_HOLD_MS, sessionId: 'main' })
  })
})
