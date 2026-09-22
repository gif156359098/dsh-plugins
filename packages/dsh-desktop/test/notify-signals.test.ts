import { describe, it, expect } from 'vitest'
import type { SessionListState } from '@deepseek-ai/dsh-api-session-controller/client'
import {
  buildListState,
  indexRunningDescendants,
  indexRunningJobs,
  pendingKindOf,
  todoProgress,
  type NotifyRow,
} from '../src/client/notify/signals'
import type { SessionStatusSnapshot } from '@deepseek-ai/dsh-client-ui-session/client'

/**
 * 官方会话 UI 状态快照工厂（0.1.6-alpha.2 契约）。
 * @param completed - sessionId → completionUnread；其余事实按缺省。
 */
function statusOf(completed: Record<string, boolean> = {}): SessionStatusSnapshot {
  const out = new Map()
  for (const [id, unread] of Object.entries(completed)) {
    out.set(id, { running: undefined, pendingInteraction: undefined, completionUnread: unread })
  }
  return out as unknown as SessionStatusSnapshot
}

/** 判定行工厂（默认：空闲、无投影事实）。 */
const row = (over: Partial<NotifyRow> & { id: string }): NotifyRow => ({
  title: `会话${over.id}`,
  running: false,
  completed: false,
  updatedAt: 0,
  todos: null,
  inboxPending: 0,
  goalActive: false,
  ...over,
})

describe('indexRunningDescendants（子代理后代聚合）', () => {
  it('单级：只计运行中的子代理', () => {
    const map = indexRunningDescendants([
      row({ id: 'main' }),
      row({ id: 'c1', origin: 'subagent', parentId: 'main', running: true }),
      row({ id: 'c2', origin: 'subagent', parentId: 'main' }),
    ])
    expect(map.get('main')).toBe(1)
    expect(map.get('c1')).toBeUndefined()
  })

  it('多级：沿 parentId 链为每级祖先累加', () => {
    const map = indexRunningDescendants([
      row({ id: 'P' }),
      row({ id: 'C', origin: 'subagent', parentId: 'P' }),
      row({ id: 'G', origin: 'subagent', parentId: 'C', running: true }),
    ])
    expect(map.get('P')).toBe(1)
    expect(map.get('C')).toBe(1)
  })

  it('环（A.parent=B、B.parent=A）不死循环', () => {
    // 官方 indexSubagentDescendants 的忠实移植：环是宿主不会产生的退化输入，
    // 此处只保证「终止 + 不出 NaN/undefined」——环内 A 会成为自己的祖先，故 A 也计 1。
    const map = indexRunningDescendants([
      row({ id: 'A', origin: 'subagent', parentId: 'B', running: true }),
      row({ id: 'B', origin: 'subagent', parentId: 'A' }),
    ])
    expect(map.get('B')).toBe(1)
    expect(map.get('A')).toBe(1)
  })

  it('非 subagent 行不参与聚合', () => {
    const map = indexRunningDescendants([
      row({ id: 'main' }),
      row({ id: 'fork', parentId: 'main', running: true }),
    ])
    expect(map.size).toBe(0)
  })
})

describe('indexRunningJobs（后台 jobs）', () => {
  it('仅 running / stopping 计入；其余视为已结束', () => {
    const map = indexRunningJobs({
      s1: [{ status: 'running' }, { status: 'completed' }],
      s2: [{ status: 'stopping' }],
      s3: [{ status: 'killed' }, { status: 'failed' }],
    })
    expect(map.get('s1')).toBe(1)
    expect(map.get('s2')).toBe(1)
    expect(map.get('s3')).toBeUndefined()
  })

  it('花名册缺席（ctx.jobs 未装配）→ 空表，不抛错', () => {
    expect(indexRunningJobs(undefined).size).toBe(0)
  })
})

/** 官方行工厂（只填本模块消费的字段，其余按官方形状占位）。 */
function summary(over: Record<string, unknown> & { id: string }): Record<string, unknown> {
  return {
    displayTitle: `会话${over.id}`,
    running: false,
    blank: false,
    updatedAt: 0,
    ...over,
  }
}

function snapshot(
  over: { byId: Record<string, unknown> } & Record<string, unknown>,
): SessionListState {
  return {
    ids: Object.keys(over.byId),
    phase: 'ready',
    ...over,
  } as unknown as SessionListState
}

describe('buildListState（快照归一化）', () => {
  it('投影 inbox / goal / todos 折算为标量事实', () => {
    const snap = snapshot({
      byId: {
        s1: summary({
          id: 's1',
          running: true,
          updatedAt: 9,
          projectionValues: {
            todos: [{ content: 'A', status: 'completed' }],
            inbox: { 'next-turn': [{}], 'next-step': [{}, {}] },
            goal: { goal: { phase: 'active' }, roundsStarted: 1, createdAt: 1, updatedAt: 2 },
          },
        }),
      },
    })
    // 0.1.6-alpha.2：完成未读不再来自会话行（行字段 completed 已移除），
    // 改由 ctx.uiSession.sessionStatus 快照按 id 传入。
    // 0.1.7-alpha.1：job 花名册不再挂在会话行上，改为第三参数传入（ctx.jobs.state 快照的 rows）。
    const state = buildListState(snap, statusOf({ s1: true }), { s1: [{ status: 'running' }] })
    const r = state.rows[0]
    expect(r.id).toBe('s1')
    expect(r.title).toBe('会话s1')
    expect(r.running).toBe(true)
    expect(r.completed).toBe(true)
    expect(r.inboxPending).toBe(3)
    expect(r.goalActive).toBe(true)
    expect(r.todos).toHaveLength(1)
    expect(state.runningJobs.get('s1')).toBe(1)
  })

  it('status 快照缺席时完成未读按 false（降级语义）', () => {
    const snap = snapshot({
      byId: {
        s1: summary({ id: 's1', running: false }),
        s2: summary({ id: 's2', running: false }),
      },
    })
    expect(buildListState(snap).rows.every((r) => r.completed === false)).toBe(true)
    expect(buildListState(snap, statusOf()).rows.every((r) => r.completed === false)).toBe(true)
    const one = buildListState(snap, statusOf({ s2: true })).rows
    expect(one.find((r) => r.id === 's1')?.completed).toBe(false)
    expect(one.find((r) => r.id === 's2')?.completed).toBe(true)
  })

  it('投影缺席 / goal=null 时按「无该事实」处理', () => {
    const snap = snapshot({
      byId: {
        s1: summary({ id: 's1' }),
        s2: summary({ id: 's2', projectionValues: { goal: null } }),
      },
    })
    const state = buildListState(snap)
    for (const r of state.rows) {
      expect(r.todos).toBeNull()
      expect(r.inboxPending).toBe(0)
      expect(r.goalActive).toBe(false)
    }
  })

  it('displayTitle 为空时回落到 title / id', () => {
    const snap = snapshot({
      byId: {
        s1: summary({ id: 's1', displayTitle: '', title: '持久标题' }),
        s2: summary({ id: 's2', displayTitle: '', title: undefined }),
      },
    })
    const state = buildListState(snap)
    expect(state.rows.find((r) => r.id === 's1')?.title).toBe('持久标题')
    expect(state.rows.find((r) => r.id === 's2')?.title).toBe('s2')
  })

  it('子代理行参与后代聚合（与快照同源）', () => {
    const snap = snapshot({
      byId: {
        main: summary({ id: 'main', running: false }),
        c1: summary({ id: 'c1', origin: 'subagent', parentId: 'main', running: true }),
      },
    })
    expect(buildListState(snap).runningDescendants.get('main')).toBe(1)
  })
})

describe('pendingKindOf / todoProgress', () => {
  it('待处理交互 kind 读取', () => {
    const pending = new Map([['s1', { kind: 'approval' }]])
    expect(pendingKindOf(pending, 's1')).toBe('approval')
    expect(pendingKindOf(pending, 's2')).toBeNull()
    expect(pendingKindOf(undefined, 's1')).toBeNull()
  })

  it('todo 进度（空/null → null）', () => {
    expect(todoProgress(null)).toBeNull()
    expect(todoProgress([])).toBeNull()
    expect(todoProgress([{ status: 'completed' }, { status: 'pending' }])).toEqual({
      done: 1,
      total: 2,
    })
  })
})
