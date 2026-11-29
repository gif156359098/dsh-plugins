// @vitest-environment node
import { describe, expect, it } from 'vitest'
import { createSeatCardModel, type SeatSettingsScopeLike } from '../src/client/card-model.js'
import { DEFAULT_ORDER } from '../src/client/order.js'

/** 手写设置替身：模拟官方 ConfigForm 的快照 / 写入 / 拒绝。 */
function fakeScope(
  options: {
    order?: unknown
    user?: Record<string, unknown>
    status?: string
    writable?: boolean
    acceptSet?: boolean
    acceptUnset?: boolean
  } = {},
) {
  const state = {
    status: options.status ?? 'ready',
    value: { order: options.order ?? [...DEFAULT_ORDER] },
    user: options.user ?? {},
    writable: options.writable ?? true,
  }
  const listeners = new Set<() => void>()
  const calls: { field: string; value?: unknown }[] = []
  const scope: SeatSettingsScopeLike = {
    getSnapshot: () => ({ ...state }),
    subscribe: (listener) => {
      listeners.add(listener)
      return () => listeners.delete(listener)
    },
    set: async (field, value) => {
      calls.push({ field, value })
      const accepted = options.acceptSet ?? true
      if (accepted) {
        state.value = { ...state.value, [field]: value }
        state.user = { ...state.user, [field]: value }
        for (const listener of listeners) listener()
      }
      return accepted
    },
    unset: async (field) => {
      calls.push({ field })
      const accepted = options.acceptUnset ?? true
      if (accepted) {
        const nextUser = { ...state.user }
        delete nextUser[field]
        state.user = nextUser
        state.value = { order: [...DEFAULT_ORDER] }
        for (const listener of listeners) listener()
      }
      return accepted
    },
  }
  return { scope, calls, state, notify: () => listeners.forEach((listener) => listener()) }
}

describe('createSeatCardModel', () => {
  it('就绪时以已提交排列作为展示值，且不脏', () => {
    const { scope } = fakeScope({ order: ['team', 'model', 'effort'] })
    const model = createSeatCardModel(scope)
    const snapshot = model.getSnapshot()
    expect(snapshot.ready).toBe(true)
    expect(snapshot.order).toEqual(['team', 'model', 'effort'])
    expect(snapshot.dirty).toBe(false)
  })

  it('坏值归一化：未知项丢弃、缺项补齐', () => {
    const { scope } = fakeScope({ order: ['nope', 'team'] })
    const model = createSeatCardModel(scope)
    expect(model.getSnapshot().order).toEqual(['team', 'model', 'effort'])
  })

  it('move 只改暂存态并置 dirty', () => {
    const { scope } = fakeScope()
    const model = createSeatCardModel(scope)
    model.move(2, -1)
    const snapshot = model.getSnapshot()
    expect(snapshot.order).toEqual(['model', 'team', 'effort'])
    expect(snapshot.committed).toEqual(['model', 'effort', 'team'])
    expect(snapshot.dirty).toBe(true)
  })

  it('移动回原位后不再算脏', () => {
    const { scope } = fakeScope()
    const model = createSeatCardModel(scope)
    model.move(2, -1)
    model.move(1, 1)
    expect(model.getSnapshot().dirty).toBe(false)
  })

  it('reorder 把首项拖到末位：暂存态一次跨两项，且置 dirty', () => {
    const { scope } = fakeScope()
    const model = createSeatCardModel(scope)
    model.reorder(0, 2)
    const snapshot = model.getSnapshot()
    expect(snapshot.order).toEqual(['effort', 'team', 'model'])
    expect(snapshot.committed).toEqual(['model', 'effort', 'team'])
    expect(snapshot.dirty).toBe(true)
  })

  it('reorder 拖回原位 / 落位越界 → 不改暂存、不置 dirty', () => {
    const { scope } = fakeScope()
    const model = createSeatCardModel(scope)
    model.reorder(1, 1)
    model.reorder(0, 3)
    model.reorder(-1, 1)
    expect(model.getSnapshot().order).toEqual(['model', 'effort', 'team'])
    expect(model.getSnapshot().dirty).toBe(false)
  })

  it('不可写或保存中时 reorder 无效（拖拽入口与写入入口一致地关掉）', () => {
    const readOnly = fakeScope({ writable: false })
    createSeatCardModel(readOnly.scope).reorder(0, 2)
    const readOnlyValue = readOnly.scope.getSnapshot().value as { order?: string[] } | undefined
    expect(readOnlyValue?.order).toEqual(['model', 'effort', 'team'])

    const savingScope = fakeScope()
    const model = createSeatCardModel(savingScope.scope)
    model.move(0, 1)
    const pending = model.save()
    model.reorder(0, 2)
    expect(model.getSnapshot().status).toBe('saving')
    return pending.then(() => {
      expect(model.getSnapshot().order).toEqual(['effort', 'model', 'team'])
    })
  })

  it('保存成功后写回、回到干净态', async () => {
    const { scope, calls } = fakeScope()
    const model = createSeatCardModel(scope)
    model.move(0, 1)
    await model.save()
    expect(calls).toEqual([{ field: 'order', value: ['effort', 'model', 'team'] }])
    expect(model.getSnapshot().dirty).toBe(false)
    expect(model.getSnapshot().status).toBe('saved')
    expect(model.getSnapshot().committed).toEqual(['effort', 'model', 'team'])
  })

  it('保存被拒绝时保留暂存值并标 error', async () => {
    const { scope } = fakeScope({ acceptSet: false })
    const model = createSeatCardModel(scope)
    model.move(0, 1)
    await model.save()
    const snapshot = model.getSnapshot()
    expect(snapshot.status).toBe('error')
    expect(snapshot.order).toEqual(['effort', 'model', 'team'])
    expect(snapshot.dirty).toBe(true)
  })

  it('不脏时保存是 no-op（不发请求）', async () => {
    const { scope, calls } = fakeScope()
    const model = createSeatCardModel(scope)
    await model.save()
    expect(calls).toEqual([])
  })

  it('恢复默认调 unset 并回到默认排列', async () => {
    const { scope, calls } = fakeScope({
      order: ['team', 'model', 'effort'],
      user: { order: ['team', 'model', 'effort'] },
    })
    const model = createSeatCardModel(scope)
    expect(model.getSnapshot().overridden).toBe(true)
    await model.resetToDefault()
    expect(calls).toEqual([{ field: 'order' }])
    expect(model.getSnapshot().order).toEqual(DEFAULT_ORDER)
    expect(model.getSnapshot().overridden).toBe(false)
  })

  it('discard 丢弃暂存编辑', () => {
    const { scope } = fakeScope()
    const model = createSeatCardModel(scope)
    model.move(0, 1)
    model.discard()
    expect(model.getSnapshot().order).toEqual(DEFAULT_ORDER)
    expect(model.getSnapshot().dirty).toBe(false)
  })

  it('未就绪时不可移动（卡片显示占位，别静默改暂存）', () => {
    const { scope } = fakeScope({ status: 'unavailable', order: undefined })
    const model = createSeatCardModel(scope)
    expect(model.getSnapshot().ready).toBe(false)
    model.move(0, 1)
    expect(model.getSnapshot().dirty).toBe(false)
  })

  it('订阅会转发设置快照变化', () => {
    const { scope, state, notify } = fakeScope()
    const model = createSeatCardModel(scope)
    let hits = 0
    const off = model.subscribe(() => (hits += 1))
    state.value = { order: ['team', 'effort', 'model'] }
    notify()
    expect(hits).toBe(1)
    expect(model.getSnapshot().committed).toEqual(['team', 'effort', 'model'])
    off()
    notify()
    expect(hits).toBe(1)
  })
})
