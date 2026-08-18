import { describe, expect, it, vi } from 'vitest'
import { createFoldCardModel, type SettingsScopeLike } from '../src/client/card-model.js'

/** 可编程 fake scope：外部可 publish 快照。 */
function fakeScope(initial: { status?: string; value?: unknown; user?: unknown; writable?: boolean } = {}) {
  let snapshot = {
    status: initial.status ?? 'ready',
    value: initial.value ?? {},
    user: initial.user ?? {},
    writable: initial.writable ?? true,
  }
  const listeners = new Set<() => void>()
  const calls: Array<[string, unknown]> = []
  const scope: SettingsScopeLike & {
    setSnapshot(s: typeof snapshot): void
    calls: typeof calls
  } = {
    calls,
    getSnapshot: () => snapshot,
    subscribe: (l) => { listeners.add(l); return () => { listeners.delete(l) } },
    set: async (field, value) => { calls.push([field, value]); return undefined },
    setSnapshot(s) {
      snapshot = s
      for (const l of listeners) l()
    },
  }
  return scope
}

describe('createFoldCardModel', () => {
  it('默认值：enabled/autoFold 均为 true', () => {
    const model = createFoldCardModel(fakeScope())
    const s = model.getSnapshot()
    expect(s.ready).toBe(true)
    expect(s.writable).toBe(true)
    expect(s.enabled).toBe(true)
    expect(s.autoFold).toBe(true)
    expect(s.dirty).toBe(false)
  })

  it('外部已设 false → 读取生效', () => {
    const model = createFoldCardModel(fakeScope({ value: { enabled: false, autoFold: false } }))
    expect(model.getSnapshot().enabled).toBe(false)
    expect(model.getSnapshot().autoFold).toBe(false)
  })

  it('编辑 → dirty；save 写入两个字段并清 dirty', async () => {
    const scope = fakeScope()
    const model = createFoldCardModel(scope)
    model.setEnabled(false)
    model.setAutoFold(false)
    expect(model.getSnapshot().dirty).toBe(true)
    await model.save()
    expect(scope.calls).toEqual([['enabled', false], ['autoFold', false]])
    expect(model.getSnapshot().dirty).toBe(false)
    expect(model.getSnapshot().status).toBe('saved')
  })

  it('save 失败 → status=error，保留 staged 值', async () => {
    const scope = fakeScope()
    const failing: SettingsScopeLike = {
      ...scope,
      set: async () => { throw new Error('boom') },
    }
    const model = createFoldCardModel(failing)
    model.setEnabled(false)
    await model.save()
    expect(model.getSnapshot().status).toBe('error')
    expect(model.getSnapshot().enabled).toBe(false)
  })

  it('discard 恢复已提交值', () => {
    const scope = fakeScope({ value: { enabled: false } })
    const model = createFoldCardModel(scope)
    model.setEnabled(true)
    expect(model.getSnapshot().dirty).toBe(true)
    model.discard()
    expect(model.getSnapshot().enabled).toBe(false)
    expect(model.getSnapshot().dirty).toBe(false)
  })

  it('resetEnabled/resetAutoFold 置回默认 true', () => {
    const scope = fakeScope({ value: { enabled: false, autoFold: false } })
    const model = createFoldCardModel(scope)
    model.resetEnabled()
    model.resetAutoFold()
    expect(model.getSnapshot().enabled).toBe(true)
    expect(model.getSnapshot().autoFold).toBe(true)
    expect(model.getSnapshot().dirty).toBe(true)
  })

  it('unready → ready=false，不渲染依据', () => {
    const model = createFoldCardModel(fakeScope({ status: 'loading' }))
    expect(model.getSnapshot().ready).toBe(false)
  })
})
