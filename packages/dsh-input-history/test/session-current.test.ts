// 2026-09-20 回归钉子：当前主视图会话的解析判据。
//
// 事故背景（0.1.6-alpha.2 插件整体失效）：官方 SessionListState 移除了 current
// 字段（导航归视图所有者），插件仍读 `list.getSnapshot().current` → 恒 undefined
// → 不拉取历史、拿不到 SessionInput、菜单守卫直接放行，全程零报错。
// 官方判据（ui-layout / ui-workspace / ui-cordis / settings-general 同款）：
// 「被 mainView 引用的那个会话就是 main 区域显示的会话」。
import { describe, expect, it } from 'vitest'
import type {
  SessionListState,
  SessionSummary,
} from '@deepseek-ai/dsh-api-session-controller/client'
import type { SessionId } from '@deepseek-ai/dsh-session/types'
import { currentSessionId } from '../src/client/session-current.js'

/** 最小行构造（只填判据用得到的字段）。 */
function row(id: string, retainedBy?: Record<string, number>): SessionSummary {
  return {
    id: id as SessionId,
    displayTitle: id,
    running: false,
    blank: false,
    updatedAt: 0,
    retainedBy,
  } as unknown as SessionSummary
}

/** 最小列表快照（0.1.6-alpha.2：无 current 字段）。 */
function list(rows: SessionSummary[]): SessionListState {
  return {
    ids: rows.map((r) => r.id),
    byId: Object.fromEntries(rows.map((r) => [r.id, r])),
    phase: 'ready',
    subagentsByParent: {},
    jobsBySession: {},
  } as unknown as SessionListState
}

describe('currentSessionId：主视图会话判据', () => {
  it('取被 mainView 持有的那个会话', () => {
    expect(currentSessionId(list([row('a', { mainView: 1 }), row('b')]))).toBe('a')
  })

  it('mainView 计数为 0 / 缺字段 / retainedBy 缺失都视为「不在主视图」', () => {
    expect(
      currentSessionId(list([row('a', { mainView: 0 }), row('b', {}), row('c')])),
    ).toBeUndefined()
  })

  it('多个被持有者时取列表首个（与官方 find 语义一致）', () => {
    expect(currentSessionId(list([row('a', { mainView: 1 }), row('b', { mainView: 2 })]))).toBe('a')
  })

  it('其它引用来源不参与判定（controllerOperation / gateway 持有 ≠ 当前会话）', () => {
    expect(
      currentSessionId(
        list([row('a', { controllerOperation: 1, gateway: 3 }), row('b', { mainView: 1 })]),
      ),
    ).toBe('b')
  })

  it('空白新会话（无任何 mainView 持有）→ undefined（等价旧 current 的空白语义）', () => {
    expect(currentSessionId(list([]))).toBeUndefined()
    expect(currentSessionId(undefined)).toBeUndefined()
  })
})
