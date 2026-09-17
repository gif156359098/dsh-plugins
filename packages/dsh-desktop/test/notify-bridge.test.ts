import { describe, it, expect } from 'vitest'
import { createNotifyBridge, type NotifyDep, type NotifyPayload } from '../src/client/notify/bridge'
import type { NotifyConfig } from '../src/client/notify/policy'
import {
  indexRunningDescendants,
  type NotifyListState,
  type NotifyRow,
} from '../src/client/notify/signals'
import { MAX_HOLD_MS, SETTLE_MS } from '../src/client/notify/constants'
import type { SessionStatusSnapshot } from '@deepseek-ai/dsh-client-ui-session/client'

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

/**
 * 测试便利面：{kind} 映射 → 官方 SessionStatus 快照。
 * 0.1.6-alpha.2 起待用户交互 / 完成未读统一由 ctx.uiSession.sessionStatus 提供
 * （取代 pendingInteractions 与会话行 completed）。
 */
function statusFrom(map: Map<string, { kind: string }>): SessionStatusSnapshot {
  const out = new Map()
  for (const [id, value] of map) {
    out.set(id, {
      running: undefined,
      pendingInteraction: { key: `pending:${id}`, kind: value.kind, sessionId: id },
      completionUnread: false,
    })
  }
  return out as unknown as SessionStatusSnapshot
}

interface HarnessOptions {
  config?: NotifyConfig | null
  /** false = 模拟 remote 服务缺席（降级部署）。 */
  withRemote?: boolean
  errors?: Record<string, string | null>
}

function harness(options: HarnessOptions = {}) {
  const calls: NotifyPayload[] = []
  const translations: Array<{ key: string; params?: Record<string, unknown> }> = []
  const listSubs: Array<() => void> = []
  const pendingSubs: Array<() => void> = []
  const remoteHandlers = new Map<string, (...args: unknown[]) => void>()
  const timers = new Map<string, { fn: () => void; ms: number }>()
  let current = listOf([])
  let pending = new Map<string, { kind: string }>()
  let now = 0
  let timerSeq = 0

  const deps: NotifyDep = {
    list: {
      getSnapshot: () => current,
      subscribe: (fn) => {
        listSubs.push(fn)
        return () => listSubs.splice(listSubs.indexOf(fn), 1)
      },
    },
    remote:
      options.withRemote === false
        ? undefined
        : {
            on: (event, fn) => {
              remoteHandlers.set(event, fn)
              return () => remoteHandlers.delete(event)
            },
          },
    status: {
      getSnapshot: () => statusFrom(pending),
      subscribe: (fn) => {
        pendingSubs.push(fn)
        return () => pendingSubs.splice(pendingSubs.indexOf(fn), 1)
      },
    },
    session: (id) => ({
      getSnapshot: () => ({ lastAgentError: options.errors?.[id] ?? null }),
    }),
    config: () => (options.config === undefined ? cfg() : options.config),
    notify: (payload) => calls.push(payload),
    t: (key, params) => {
      translations.push({ key, params })
      return key
    },
    now: () => now,
    setTimer: (fn, ms) => {
      const id = `t${++timerSeq}`
      timers.set(id, { fn, ms })
      return () => timers.delete(id)
    },
  }

  const bridge = createNotifyBridge(deps)
  const stop = bridge.start()

  return {
    bridge,
    stop,
    calls,
    translations,
    timers,
    listSubs,
    pendingSubs,
    remoteHandlers,
    set: (specs: Spec[], jobs: Record<string, number> = {}) => {
      current = listOf(specs, jobs)
    },
    setPending: (map: Map<string, { kind: string }>) => {
      pending = map
    },
    emitList: () => [...listSubs].forEach((fn) => fn()),
    emitPending: () => [...pendingSubs].forEach((fn) => fn()),
    remote: (event: string, ...args: unknown[]) => remoteHandlers.get(event)?.(...args),
    setNow: (value: number) => {
      now = value
    },
    fireTimers: () => {
      const all = [...timers.values()]
      timers.clear()
      all.forEach((timer) => timer.fn())
    },
    ofType: (type: NotifyPayload['type']) => calls.filter((call) => call.type === type),
    transKey: (key: string) => translations.filter((entry) => entry.key === key),
  }
}

describe('notify/bridge：订阅与生命周期', () => {
  it('start 订阅 list + pending + 三个 remote 事件；dispose 全部退订并清计时器', () => {
    const h = harness()
    h.set([
      { id: 'main', running: true },
      { id: 'c1', sub: true, parent: 'main', running: true },
    ])
    h.emitList() // 抑制 → 排 settle / hold
    expect(h.timers.size).toBe(2)
    expect(h.listSubs).toHaveLength(1)
    expect(h.pendingSubs).toHaveLength(1)
    expect([...h.remoteHandlers.keys()].sort()).toEqual([
      'api-session/activity',
      'api-session/error',
      'api-session/status',
    ])
    h.stop()
    expect(h.listSubs).toHaveLength(0)
    expect(h.pendingSubs).toHaveLength(0)
    expect(h.remoteHandlers.size).toBe(0)
    expect(h.timers.size).toBe(0)
  })

  it('配置未加载（null）时基线 pass 静默，不消费纪元', () => {
    const h = harness({ config: null })
    h.set([{ id: 'main', running: true, todos: DONE }])
    h.emitList()
    h.set([{ id: 'main', todos: DONE }])
    h.emitList()
    expect(h.calls).toHaveLength(0)
  })
})

describe('notify/bridge：降级路径（remote 缺席）', () => {
  it('无 remote 时凭列表边沿 + 本地 running 边沿仍能通知一次', () => {
    const h = harness({ withRemote: false })
    h.set([{ id: 'main', todos: DONE }])
    h.emitList()
    h.set([{ id: 'main', running: true, todos: DONE }])
    h.emitList()
    h.set([{ id: 'main', todos: DONE }])
    h.emitList()
    expect(h.ofType('task-done')).toHaveLength(1)
  })
})

describe('notify/bridge：remote 事件驱动', () => {
  it('api-session/activity 开纪元，api-session/status(running=false) 触发判定', () => {
    const h = harness()
    h.set([{ id: 'main', running: true, todos: DONE }])
    h.remote('api-session/activity', 'main')
    // 列表未更新（模拟帧序：状态事件先到）→ 仍应凭 status 事件求值
    h.set([{ id: 'main', todos: DONE }])
    h.remote('api-session/status', 'main', false)
    const done = h.ofType('task-done')
    expect(done).toHaveLength(1)
    expect(done[0]?.sessionId).toBe('main')
  })

  it('api-session/error → task-fail（文案走 notif.taskFailBody）', () => {
    const h = harness()
    h.set([{ id: 'main', running: true }])
    h.emitList()
    h.remote('api-session/error', 'main', '模型调用失败')
    expect(h.ofType('task-fail')).toHaveLength(1)
    expect(h.transKey('notif.taskFailBody')[0]?.params).toMatchObject({ title: '会话main' })
  })

  it('会话快照 lastAgentError 参与判定（列表变化时惰性读取，压制完成通知）', () => {
    const h = harness({ errors: { main: 'boom' } })
    h.set([{ id: 'main', running: true }])
    h.remote('api-session/activity', 'main')
    h.set([{ id: 'main' }])
    h.emitList()
    expect(h.ofType('task-done')).toHaveLength(0)
    expect(h.ofType('task-fail')).toHaveLength(1)
  })
})

describe('notify/bridge：待用户交互', () => {
  it('pending 升起 → approval / question 通知，且不夹带完成通知', () => {
    const h = harness()
    h.set([{ id: 'main', running: true }])
    h.emitList()
    h.setPending(new Map([['main', { kind: 'approval' }]]))
    h.emitPending()
    h.set([{ id: 'main' }])
    h.emitList()
    expect(h.ofType('approval')).toHaveLength(1)
    expect(h.ofType('task-done')).toHaveLength(0)

    h.setPending(new Map([['main', { kind: 'plan-review' }]]))
    h.emitPending()
    const q = h.ofType('question')
    expect(q).toHaveLength(1)
    expect(h.transKey('notif.planReviewTitle')).toHaveLength(1)
  })
})

describe('notify/bridge：调度与文案', () => {
  it('schedule → setTimer；计时器触发后复查放行', () => {
    const h = harness()
    h.set([
      { id: 'main', running: true, todos: DONE },
      { id: 'c1', sub: true, parent: 'main', running: true },
    ])
    h.remote('api-session/activity', 'main')
    h.set([
      { id: 'main', todos: DONE },
      { id: 'c1', sub: true, parent: 'main', running: true },
    ])
    h.emitList()
    expect(h.ofType('task-done')).toHaveLength(0)
    expect([...h.timers.values()].map((t) => t.ms).sort((a, b) => a - b)).toEqual([
      SETTLE_MS,
      MAX_HOLD_MS,
    ])
    // 静默变化（未发订阅通知）→ 由 settle 计时器触发复查
    h.set([
      { id: 'main', todos: DONE },
      { id: 'c1', sub: true, parent: 'main' },
    ])
    h.fireTimers()
    expect(h.ofType('task-done')).toHaveLength(1)
  })

  it('文案：无 todo → taskDoneBody；有 todo → taskDoneProgressBody 带进度', () => {
    const h = harness()
    h.set([{ id: 'a', running: true }])
    h.remote('api-session/activity', 'a')
    h.set([{ id: 'a' }])
    h.emitList()
    expect(h.transKey('notif.taskDoneBody')).toHaveLength(1)

    h.set([{ id: 'b', running: true, todos: DONE }])
    h.remote('api-session/activity', 'b')
    h.set([{ id: 'b', todos: DONE }])
    h.emitList()
    expect(h.transKey('notif.taskDoneProgressBody')[0]?.params).toMatchObject({
      title: '会话b',
      done: '1',
      total: '1',
    })
  })

  it('文案：stuck 兜底 → taskDoneStuckBody 带剩余后台数', () => {
    const h = harness()
    h.set([
      { id: 'main', running: true, todos: DONE },
      { id: 'c1', sub: true, parent: 'main', running: true },
    ])
    h.remote('api-session/activity', 'main')
    h.set([
      { id: 'main', todos: DONE },
      { id: 'c1', sub: true, parent: 'main', running: true },
    ])
    h.emitList()
    h.setNow(MAX_HOLD_MS + 1)
    h.emitList()
    expect(h.ofType('task-done')).toHaveLength(1)
    expect(h.transKey('notif.taskDoneStuckBody')[0]?.params).toMatchObject({ count: '1' })
  })

  it('config 从 null 就绪后，新纪元按配置正常通知（静默基线不卡死桥）', () => {
    const calls: NotifyPayload[] = []
    const subs: Array<() => void> = []
    const handlers = new Map<string, (...args: unknown[]) => void>()
    let config: NotifyConfig | null = null
    let state = listOf([{ id: 's1', running: true, todos: DONE }])
    const bridge = createNotifyBridge({
      list: {
        getSnapshot: () => state,
        subscribe: (fn) => {
          subs.push(fn)
          return () => subs.splice(subs.indexOf(fn), 1)
        },
      },
      remote: {
        on: (event, fn) => {
          handlers.set(event, fn)
          return () => handlers.delete(event)
        },
      },
      status: { getSnapshot: () => statusFrom(new Map()), subscribe: () => () => {} },
      session: () => ({ getSnapshot: () => ({ lastAgentError: null }) }),
      config: () => config,
      notify: (payload) => calls.push(payload),
      t: (key) => key,
      now: () => 0,
      setTimer: () => () => {},
    })
    bridge.start()
    // 配置未加载：会话已在运行（基线）→ 记录纪元但不通知
    handlers.get('api-session/activity')?.('s1')
    expect(calls).toHaveLength(0)
    // 配置就绪 → 回合结束 → 正常通知
    config = cfg()
    state = listOf([{ id: 's1', todos: DONE }])
    subs.forEach((fn) => fn())
    expect(calls.filter((call) => call.type === 'task-done')).toHaveLength(1)
  })

  it('_reset 后同一纪元边沿可再次通知', () => {
    const h = harness()
    h.set([{ id: 's1', running: true, todos: DONE }])
    h.remote('api-session/activity', 's1')
    h.set([{ id: 's1', todos: DONE }])
    h.emitList()
    expect(h.ofType('task-done')).toHaveLength(1)
    h.bridge._reset()
    h.set([{ id: 's1', running: true, todos: DONE }])
    h.remote('api-session/activity', 's1')
    h.set([{ id: 's1', todos: DONE }])
    h.emitList()
    expect(h.ofType('task-done')).toHaveLength(2)
  })

  it('状态未变的会话在列表重发布时不重复读会话快照（惰性）', () => {
    let reads = 0
    const calls: NotifyPayload[] = []
    let state = listOf([{ id: 's1', running: true, todos: DONE }])
    const subs: Array<() => void> = []
    const bridge = createNotifyBridge({
      list: {
        getSnapshot: () => state,
        subscribe: (fn) => {
          subs.push(fn)
          return () => subs.splice(subs.indexOf(fn), 1)
        },
      },
      remote: undefined,
      status: { getSnapshot: () => statusFrom(new Map()), subscribe: () => () => {} },
      session: () => ({
        getSnapshot: () => {
          reads += 1
          return { lastAgentError: null }
        },
      }),
      config: () => cfg(),
      notify: (payload) => calls.push(payload),
      t: (key) => key,
      now: () => 0,
      setTimer: () => () => {},
    })
    bridge.start()
    const afterStart = reads
    expect(afterStart).toBe(1) // 基线 pass 读一次
    state = listOf([{ id: 's1', running: true, todos: DONE }])
    subs.forEach((fn) => fn())
    subs.forEach((fn) => fn())
    expect(reads).toBe(afterStart) // 运行位未变 → 不再读
    state = listOf([{ id: 's1', todos: DONE }])
    subs.forEach((fn) => fn())
    expect(reads).toBe(afterStart + 1) // 下降沿 → 读一次
  })

  it('分类型开关关闭 → 不通知该类型', () => {
    const h = harness({ config: cfg({ taskDone: false }) })
    h.set([{ id: 'a', running: true }])
    h.remote('api-session/activity', 'a')
    h.set([{ id: 'a' }])
    h.emitList()
    expect(h.calls).toHaveLength(0)
  })
})
