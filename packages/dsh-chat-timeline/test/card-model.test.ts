import { describe, expect, it, vi } from 'vitest'
import { createTimelineCardModel, type SettingsScopeLike } from '../src/client/card-model.js'

function fakeScope(initial: { enabled?: boolean; side?: 'left' | 'right' } = {}) {
  const state = {
    // 与 dsh-turn-status 的 fakeScope 一致：status 需可再赋值（测试里会置为 'loading'），
    // 不能收窄为字面量 'ready'（否则 tsc 报 TS2322）。
    status: 'ready' as string,
    writable: true,
    value: { enabled: true, side: 'right' as const, ...initial },
    user: {},
  }
  const listeners = new Set<() => void>()
  const scope: SettingsScopeLike = {
    getSnapshot: () => ({ ...state }),
    subscribe: (l) => {
      listeners.add(l)
      return () => listeners.delete(l)
    },
    set: vi.fn(async () => {}),
  }
  return { scope, state, listeners }
}

describe('createTimelineCardModel', () => {
  it('默认值：enabled=true、side=right、dirty=false', () => {
    const { scope } = fakeScope()
    const m = createTimelineCardModel(scope)
    const s = m.getSnapshot()
    expect(s.enabled).toBe(true)
    expect(s.side).toBe('right')
    expect(s.dirty).toBe(false)
  })

  it('编辑字段后 dirty=true，save 写入 scope.set 并归零', async () => {
    const { scope } = fakeScope()
    const m = createTimelineCardModel(scope)
    m.setEnabled(false)
    m.setSide('left')
    expect(m.getSnapshot().dirty).toBe(true)
    await m.save()
    expect(scope.set).toHaveBeenCalledWith('enabled', false)
    expect(scope.set).toHaveBeenCalledWith('side', 'left')
    expect(m.getSnapshot().dirty).toBe(false)
  })

  it('discard 丢弃未保存修改', () => {
    const { scope } = fakeScope({ side: 'left' })
    const m = createTimelineCardModel(scope)
    m.setSide('right')
    m.discard()
    expect(m.getSnapshot().side).toBe('left')
    expect(m.getSnapshot().dirty).toBe(false)
  })

  it('save 失败置 error 并保留 staged', async () => {
    const { scope } = fakeScope()
    ;(scope.set as ReturnType<typeof vi.fn>).mockRejectedValueOnce(new Error('nope'))
    const m = createTimelineCardModel(scope)
    m.setSide('left')
    await m.save()
    expect(m.getSnapshot().status).toBe('error')
    expect(m.getSnapshot().side).toBe('left')
  })

  it('ready 前 snapshot.ready=false', () => {
    const { scope, state } = fakeScope()
    state.status = 'loading'
    const m = createTimelineCardModel(scope)
    expect(m.getSnapshot().ready).toBe(false)
  })
})
