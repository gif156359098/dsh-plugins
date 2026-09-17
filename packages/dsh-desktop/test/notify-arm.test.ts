// 2026-09-11 通知重构的回归钉子：通知桥必须在 remote/uiSession 注入回调【内部】创建。
//
// 事故背景：重构时把「待用户交互」信号源从「同步可读的会话列表行字段」换成了
// 「异步注入的 ctx.uiSession 状态源」（当时是 pendingInteractions，0.1.6-alpha.2 起为
// sessionStatus），但仍在 apply 里同步读取注入结果。
// ctx.inject 的回调是延迟执行的 —— 实测 dsh 0.1.5-rc.2 下 remote / uiSession 比插件
// apply 晚 4~6ms 到达，于是 `pendingFace ?? 空快照` 永久取到兜底值，
// 「权限申请 / AI 提问」通知静默失效（task-done 走 running/completed 另有路径，故未暴露）。
//
// 本测试用真实的 apply + 记录式假 ctx 钉死该契约：apply 期间不得注册通知桥 effect。
import { describe, expect, it } from 'vitest'
import { apply } from '../src/client/index'

const BRIDGE_EFFECT = 'dsh-desktop: notify bridge'

interface RecordedInject {
  deps: string[]
  run: (injected: unknown) => void
}

function makeCtx() {
  const injected: RecordedInject[] = []
  const effects: string[] = []
  const ctx = {
    locale: { register: () => {}, bind: () => (key: string) => key },
    slots: {
      inject: () => {},
      register: () => ({ dispose: () => {} }),
    },
    sessions: {
      // 官方 SessionListState 的最小形状（buildListState 读 byId + jobsBySession）
      list: { getSnapshot: () => ({ byId: {}, jobsBySession: {} }), subscribe: () => () => {} },
      binding: () => undefined,
    },
    effect: (fn: () => (() => void) | void, name?: string) => {
      effects.push(name ?? '')
      return fn()
    },
    inject: (deps: string[], cb: (injected: unknown) => void) => {
      injected.push({ deps, run: cb })
    },
  }
  return { ctx, injected, effects }
}

describe('客户端接线：通知桥的创建时机（服务迟到是常态）', () => {
  it('apply 期间不得创建通知桥 —— remote/uiSession 此刻必然未就绪', () => {
    const h = makeCtx()
    apply(h.ctx as never)
    expect(h.effects).not.toContain(BRIDGE_EFFECT)
  })

  it('注入回调触发后才创建唯一一座通知桥，且依赖声明为 remote + uiSession', () => {
    const h = makeCtx()
    apply(h.ctx as never)

    const notifyInject = h.injected.find((c) => c.deps.includes('uiSession'))
    expect(notifyInject, '通知桥必须经 ctx.inject 等待 remote/uiSession').toBeDefined()
    expect([...notifyInject!.deps].sort()).toEqual(['remote', 'uiSession'])

    notifyInject!.run({
      remote: { $on: () => () => {} },
      uiSession: {
        // 0.1.6-alpha.2：pendingInteractions 已移除，改由 sessionStatus 提供
        sessionStatus: { getSnapshot: () => new Map(), subscribe: () => () => {} },
      },
    })
    expect(h.effects.filter((name) => name === BRIDGE_EFFECT)).toHaveLength(1)
  })
})
