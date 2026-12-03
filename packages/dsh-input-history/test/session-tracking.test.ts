// 2026-09-20 回归钉子：真实 apply 的会话接线（插件不得「静默变哑」）。
//
// 事故背景：0.1.6-alpha.2 起 list 快照无 current，插件读不到当前会话 →
// ① 从不请求 /api/dsh-input-history；② keydown 处理器拿不到 SessionInput；
// ③ 菜单守卫恒 false 直接放行。三处都是「无异常、无日志、纯静默」，
// 因此必须由接线测试钉死：**只要列表里有 mainView 持有的会话，就必须发起拉取**。
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type {
  SessionListState,
  SessionSummary,
} from '@deepseek-ai/dsh-api-session-controller/client'
import { apply } from '../src/client/index'

describe('客户端接线：当前会话解析与历史拉取', () => {
  let fetchMock: ReturnType<typeof vi.fn>
  let listeners: Record<string, Array<(event: unknown) => void>>
  let listSnapshot: SessionListState

  beforeEach(() => {
    listeners = {}
    // 只桩掉 apply 用到的两个 DOM 入口（测试不覆盖按键手势本身，
    // 按键端到端行为由 scripts/probes 的真实页面断言覆盖）。
    vi.stubGlobal('document', {
      addEventListener: (type: string, fn: (event: unknown) => void) => {
        ;(listeners[type] ??= []).push(fn)
      },
      removeEventListener: () => {},
    })
    fetchMock = vi.fn(
      async () =>
        new Response(JSON.stringify({ entries: [], total: 0, hasMore: false }), {
          status: 200,
          headers: { 'content-type': 'application/json' },
        }),
    )
    vi.stubGlobal('fetch', fetchMock)
    listSnapshot = makeList([{ id: 'sess-1', mainView: 1 }])
  })

  afterEach(() => {
    vi.unstubAllGlobals()
  })

  function makeList(rows: Array<{ id: string; mainView?: number }>): SessionListState {
    const byId: Record<string, SessionSummary> = {}
    for (const r of rows) {
      byId[r.id] = {
        id: r.id,
        displayTitle: r.id,
        running: false,
        blank: false,
        updatedAt: 0,
        retainedBy: r.mainView === undefined ? {} : { mainView: r.mainView },
      } as unknown as SessionSummary
    }
    return {
      ids: rows.map((r) => r.id),
      byId,
      phase: 'ready',
      subagentsByParent: {},
      jobsBySession: {},
    } as unknown as SessionListState
  }

  /** 会话引用桩：ready 由用例手动 resolve，release 可断言（就绪门控测试用）。 */
  function makeRetain() {
    const refs: Array<{ id: string; resolve: () => void; release: ReturnType<typeof vi.fn> }> = []
    const retain = (id: string) => {
      let resolve!: () => void
      const ready = new Promise<void>((r) => {
        resolve = r
      })
      const release = vi.fn()
      refs.push({ id, resolve, release })
      return { ready, release }
    }
    return { retain, refs }
  }

  function makeCtx(options: { retain?: (id: string) => unknown } = {}) {
    const effects: string[] = []
    let notify = () => {}
    const ctx = {
      locale: { register: () => () => {}, bind: () => (key: string) => key },
      // 0.1.7-alpha.1：ctx.settingsScope.bind() → ctx.configForms.get(条目 id)
      configForms: {
        get: () => ({
          getSnapshot: () => ({ status: 'ready', value: { maxEntries: 256 }, writable: true }),
          subscribe: () => () => {},
          mutate: async () => true,
        }),
      },
      slots: {
        inject: (_key: string, run: () => unknown) => {
          run()
          return () => {}
        },
        register: () => () => {},
      },
      sessions: {
        list: {
          getSnapshot: () => listSnapshot,
          subscribe: (fn: () => void) => {
            notify = fn
            return () => {}
          },
        },
        scope: () => ({ tag: 'agent-scope' }),
        ...(options.retain === undefined ? {} : { retain: options.retain }),
      },
      uiConversation: {
        binding: () => ({
          target: () => ({
            getSnapshot: () => ({ legacy: { nodes: [] } }),
            subscribe: () => () => {},
          }),
        }),
      },
      conversation: { input: { for: () => ({ setDraft: () => {} }) } },
      inputTriggers: { sessionOf: () => ({ menu: { getSnapshot: () => ({ open: false }) } }) },
      effect: (fn: () => (() => void) | void, name?: string) => {
        effects.push(name ?? '')
        return fn()
      },
    }
    return { ctx, effects, notify: () => notify() }
  }

  const requestedUrls = (): string[] => fetchMock.mock.calls.map((call) => String(call[0]))

  it('apply 后必须为 mainView 持有的会话拉取历史（旧代码恒不拉取）', async () => {
    const h = makeCtx()
    apply(h.ctx as never)
    await vi.waitFor(() => expect(fetchMock).toHaveBeenCalled())
    expect(requestedUrls()[0]).toBe('/api/dsh-input-history?sessionId=sess-1&limit=256')
  })

  it('空白新会话（无 mainView 持有）→ 不拉取（与旧 current 的空白语义一致）', async () => {
    listSnapshot = makeList([])
    const h = makeCtx()
    apply(h.ctx as never)
    await new Promise((resolve) => setTimeout(resolve, 20))
    expect(fetchMock).not.toHaveBeenCalled()
  })

  it('会话切换到另一个 mainView 持有的会话 → 重新拉取（订阅生效）', async () => {
    const h = makeCtx()
    apply(h.ctx as never)
    await vi.waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(1))
    listSnapshot = makeList([{ id: 'sess-2', mainView: 1 }])
    h.notify()
    await vi.waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(2))
    expect(requestedUrls()[1]).toBe('/api/dsh-input-history?sessionId=sess-2&limit=256')
  })

  // 2026-09-23 事故：桌面壳下客户端先显示会话、host 后按需加载，
  // 期间查询拿到 404 "session not found"。旧实现只拉一次、失败即置 error
  // 永久降级（控制台留下一条 dsh-app://app/api/dsh-input-history… 404）。
  const notFound = () => new Response('session not found', { status: 404 })
  const okWith = (text: string) =>
    new Response(
      JSON.stringify({ entries: [{ seq: 1, time: 1, turn: 1, text }], total: 1, hasMore: false }),
      {
        status: 200,
        headers: { 'content-type': 'application/json' },
      },
    )

  it('首次 404 → 退避重试；成功后不再重试（请求 URL 始终同一会话）', async () => {
    let calls = 0
    fetchMock.mockImplementation(async () => {
      calls += 1
      return calls === 1 ? notFound() : okWith('hello')
    })
    const h = makeCtx()
    apply(h.ctx as never)
    await vi.waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(2), { timeout: 3000 })
    await new Promise((resolve) => setTimeout(resolve, 1200))
    expect(fetchMock).toHaveBeenCalledTimes(2)
    expect(new Set(requestedUrls()).size).toBe(1)
  })

  it('持续 404 → 重试次数有限（1 次首拉 + 3 次退避重试后放弃）', async () => {
    fetchMock.mockImplementation(async () => notFound())
    const h = makeCtx()
    apply(h.ctx as never)
    await vi.waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(4), { timeout: 8000 })
    await new Promise((resolve) => setTimeout(resolve, 1500))
    expect(fetchMock).toHaveBeenCalledTimes(4)
  }, 15000)

  it('重试待定期间切换会话 → 旧会话的重试作废（不污染新会话）', async () => {
    fetchMock.mockImplementation(async () => notFound())
    const h = makeCtx()
    apply(h.ctx as never)
    await vi.waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(1))
    listSnapshot = makeList([{ id: 'sess-2', mainView: 1 }])
    h.notify()
    await vi.waitFor(() => expect(requestedUrls().some((u) => u.includes('sess-2'))).toBe(true))
    // 超过第一段退避（250ms）后，sess-1 不应再出现新的请求
    await new Promise((resolve) => setTimeout(resolve, 700))
    expect(requestedUrls().filter((u) => u.includes('sess-1')).length).toBe(1)
  })

  it('两个接线 effect 都已注册（会话跟踪 + 全局按键）', () => {
    const h = makeCtx()
    apply(h.ctx as never)
    expect(h.effects).toContain('dsh-input-history: session tracking')
    expect(h.effects).toContain('dsh-input-history: listeners')
    expect(listeners.keydown?.length).toBe(1)
    expect(listeners.input?.length).toBe(1)
  })

  // 2026-12-03：首次请求必须门控在「会话就绪」之后——客户端列表来自目录元数据，
  // host 按需加载会话，挂载即查会拿到 404 session not found（桌面壳控制台红字）。
  it('会话就绪（retain.ready）之前不请求；就绪后拉一次并立即释放引用', async () => {
    const gate = makeRetain()
    const h = makeCtx({ retain: gate.retain })
    apply(h.ctx as never)
    await new Promise((resolve) => setTimeout(resolve, 50))
    expect(fetchMock).not.toHaveBeenCalled()
    expect(gate.refs).toHaveLength(1)
    expect(gate.refs[0].id).toBe('sess-1')

    gate.refs[0].resolve()
    await vi.waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(1))
    expect(requestedUrls()[0]).toBe('/api/dsh-input-history?sessionId=sess-1&limit=256')
    // 引用只借用 open 结果：拿到就释放，不延长会话生命周期。
    expect(gate.refs[0].release).toHaveBeenCalledTimes(1)
  })

  it('就绪等待期间切换会话 → 旧会话迟到的就绪不触发旧会话请求（仍释放引用）', async () => {
    const gate = makeRetain()
    const h = makeCtx({ retain: gate.retain })
    apply(h.ctx as never)
    await vi.waitFor(() => expect(gate.refs).toHaveLength(1))

    listSnapshot = makeList([{ id: 'sess-2', mainView: 1 }])
    h.notify()
    await vi.waitFor(() => expect(gate.refs).toHaveLength(2))

    gate.refs[0].resolve() // 旧会话迟到的就绪
    await new Promise((resolve) => setTimeout(resolve, 50))
    expect(requestedUrls().filter((u) => u.includes('sess-1'))).toHaveLength(0)
    expect(gate.refs[0].release).toHaveBeenCalledTimes(1)

    gate.refs[1].resolve()
    await vi.waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(1))
    expect(requestedUrls()[0]).toContain('sess-2')
  })

  it('运行时没有 retain（旧宿主）→ 退回立即拉取（保持原行为）', async () => {
    const h = makeCtx()
    apply(h.ctx as never)
    await vi.waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(1))
    expect(requestedUrls()[0]).toBe('/api/dsh-input-history?sessionId=sess-1&limit=256')
  })
})
