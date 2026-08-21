import { describe, expect, it } from 'vitest'
import { createFoldCardModel, type SettingsScopeLike } from '../src/client/card-model.js'

/** 可编程 fake scope：外部可 publish 快照。 */
function fakeScope(
  initial: { status?: string; value?: unknown; user?: unknown; writable?: boolean } = {},
) {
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
    subscribe: (l) => {
      listeners.add(l)
      return () => {
        listeners.delete(l)
      }
    },
    set: async (field, value) => {
      calls.push([field, value])
      return undefined
    },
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
    expect(scope.calls).toEqual([
      ['enabled', false],
      ['autoFold', false],
    ])
    expect(model.getSnapshot().dirty).toBe(false)
    expect(model.getSnapshot().status).toBe('saved')
  })

  it('save 失败 → status=error，保留 staged 值', async () => {
    const scope = fakeScope()
    const failing: SettingsScopeLike = {
      ...scope,
      set: async () => {
        throw new Error('boom')
      },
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

  it('loading → ready 过渡后 seed 一次；再次 publish 不重播种、staged 保留', () => {
    const scope = fakeScope({ status: 'loading' })
    const model = createFoldCardModel(scope)
    expect(model.getSnapshot().ready).toBe(false)
    model.subscribe(() => {})
    // loading → ready：seed 以 scope 已提交值为准初始化 staged（默认字段回落 true）
    scope.setSnapshot({ status: 'ready', value: { enabled: false }, user: {}, writable: true })
    const s = model.getSnapshot()
    expect(s.ready).toBe(true)
    expect(s.enabled).toBe(false)
    expect(s.autoFold).toBe(true)
    expect(s.dirty).toBe(false) // 相对新基线
    // seed 路径只跑一次：就绪后的 publish 只刷新 baseline，不重播种覆盖 staged
    model.setEnabled(true)
    scope.setSnapshot({
      status: 'ready',
      value: { enabled: false, autoFold: false },
      user: {},
      writable: true,
    })
    const s2 = model.getSnapshot()
    expect(s2.enabled).toBe(true)
    expect(s2.autoFold).toBe(true)
    expect(s2.dirty).toBe(true)
  })

  it('挂载即 ready 时，后续 publish 不覆盖 staged 草稿（回归）', () => {
    const scope = fakeScope({ value: { enabled: true, autoFold: true } })
    const model = createFoldCardModel(scope)
    model.subscribe(() => {})
    model.setEnabled(false)
    scope.setSnapshot({
      status: 'ready',
      value: { enabled: true, autoFold: false },
      user: {},
      writable: true,
    })
    const s = model.getSnapshot()
    expect(s.enabled).toBe(false) // staged 保留
    expect(s.autoFold).toBe(true) // 新 scope 值不写入 staged
    expect(s.dirty).toBe(true) // baseline 已刷新为 {enabled:true, autoFold:false}
  })

  it('外部 scope 变更 publish → baseline 刷新、dirty 重算，staged 保留', () => {
    const scope = fakeScope({ value: { enabled: true, autoFold: true } })
    const model = createFoldCardModel(scope)
    model.subscribe(() => {})
    model.setEnabled(false)
    expect(model.getSnapshot().dirty).toBe(true)
    scope.setSnapshot({
      status: 'ready',
      value: { enabled: true, autoFold: false },
      user: {},
      writable: true,
    })
    expect(model.getSnapshot().enabled).toBe(false)
    expect(model.getSnapshot().dirty).toBe(true)
    // staged 恰好等于新 scope 值 → clean
    scope.setSnapshot({
      status: 'ready',
      value: { enabled: false, autoFold: true },
      user: {},
      writable: true,
    })
    expect(model.getSnapshot().dirty).toBe(false)
  })

  it('overridden 标记来自 user 层字段 presence，publish 后随 user 刷新', () => {
    const scope = fakeScope({ value: { enabled: false }, user: { enabled: true } })
    const model = createFoldCardModel(scope)
    expect(model.getSnapshot().enabledOverridden).toBe(true)
    expect(model.getSnapshot().autoFoldOverridden).toBe(false)
    model.subscribe(() => {})
    scope.setSnapshot({
      status: 'ready',
      value: { enabled: false },
      user: { autoFold: false },
      writable: true,
    })
    const s = model.getSnapshot()
    expect(s.enabledOverridden).toBe(false)
    expect(s.autoFoldOverridden).toBe(true)
  })
})
