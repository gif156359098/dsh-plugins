// @vitest-environment node
import { describe, expect, it } from 'vitest'
import {
  createSeatCardModel,
  type SeatSettingsOp,
  type SeatSettingsScopeLike,
} from '../src/client/card-model.js'
import { DEFAULT_ORDER } from '../src/client/order.js'

/** 手写设置替身：模拟官方 ConfigForm 的快照 / 写入 / 拒绝。 */
function fakeScope(
  options: {
    order?: unknown
    defaultTeam?: unknown
    user?: Record<string, unknown>
    status?: string
    writable?: boolean
    revision?: number
    acceptMutate?: boolean
  } = {},
) {
  const state: {
    status: string
    value: Record<string, unknown>
    user: Record<string, unknown>
    writable: boolean
    revision: number
  } = {
    status: options.status ?? 'ready',
    value: { order: options.order ?? [...DEFAULT_ORDER] },
    user: options.user ?? {},
    writable: options.writable ?? true,
    revision: options.revision ?? 1,
  }
  if (options.defaultTeam !== undefined) state.value.defaultTeam = options.defaultTeam
  const listeners = new Set<() => void>()
  const calls: { field: string; value?: unknown }[] = []
  const batches: SeatSettingsOp[][] = []
  const revisions: (number | undefined)[] = []
  const scope: SeatSettingsScopeLike = {
    getSnapshot: () => ({ ...state }),
    subscribe: (listener) => {
      listeners.add(listener)
      return () => listeners.delete(listener)
    },
    mutate: async (ops, expectedRevision) => {
      batches.push(ops.map((op) => ({ ...op, path: [...op.path] })))
      revisions.push(expectedRevision)
      for (const op of ops) {
        const field = op.path[0]!
        calls.push(op.op === 'set' ? { field, value: op.value } : { field })
      }
      const accepted = options.acceptMutate ?? true
      if (accepted) {
        for (const op of ops) {
          const field = op.path[0]!
          if (op.op === 'set') {
            state.value = { ...state.value, [field]: op.value }
            state.user = { ...state.user, [field]: op.value }
          } else {
            const nextUser = { ...state.user }
            delete nextUser[field]
            state.user = nextUser
            // 官方 unset 让该字段回到组合层默认：order 回默认排列，defaultTeam 直接消失。
            const nextValue = { ...state.value }
            if (field === 'order') nextValue.order = [...DEFAULT_ORDER]
            else delete nextValue[field]
            state.value = nextValue
          }
        }
        for (const listener of listeners) listener()
      }
      return accepted
    },
  }
  return {
    scope,
    calls,
    batches,
    revisions,
    state,
    notify: () => listeners.forEach((listener) => listener()),
  }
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
    const { scope, calls, batches } = fakeScope()
    const model = createSeatCardModel(scope)
    model.move(0, 1)
    await model.save()
    expect(batches).toHaveLength(1)
    expect(calls).toEqual([{ field: 'order', value: ['effort', 'model', 'team'] }])
    expect(model.getSnapshot().dirty).toBe(false)
    expect(model.getSnapshot().status).toBe('saved')
    expect(model.getSnapshot().committed).toEqual(['effort', 'model', 'team'])
  })

  it('保存被拒绝时保留暂存值并标 error', async () => {
    const { scope } = fakeScope({ acceptMutate: false })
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

  it('mutate 抛错按失败处理，保留暂存待重试', async () => {
    const { scope } = fakeScope()
    scope.mutate = async () => {
      throw new Error('boom')
    }
    const model = createSeatCardModel(scope)
    model.move(0, 1)
    await model.save()
    expect(model.getSnapshot().status).toBe('error')
    expect(model.getSnapshot().order).toEqual(['effort', 'model', 'team'])
    expect(model.getSnapshot().dirty).toBe(true)
  })

  it('恢复默认只暂存，保存时才 unset', async () => {
    const { scope, calls } = fakeScope({
      order: ['team', 'model', 'effort'],
      user: { order: ['team', 'model', 'effort'] },
    })
    const model = createSeatCardModel(scope)
    expect(model.getSnapshot().overridden).toBe(true)
    model.resetToDefault()
    expect(calls).toEqual([])
    expect(model.getSnapshot().order).toEqual(DEFAULT_ORDER)
    expect(model.getSnapshot().orderReset).toBe(true)
    expect(model.getSnapshot().dirty).toBe(true)
    await model.save()
    expect(calls).toEqual([{ field: 'order' }])
    expect(model.getSnapshot().order).toEqual(DEFAULT_ORDER)
    expect(model.getSnapshot().overridden).toBe(false)
    expect(model.getSnapshot().orderReset).toBe(false)
    expect(model.getSnapshot().dirty).toBe(false)
  })

  it('恢复默认可被 discard 撤销', () => {
    const { scope, calls } = fakeScope({
      order: ['team', 'model', 'effort'],
      user: { order: ['team', 'model', 'effort'] },
    })
    const model = createSeatCardModel(scope)
    model.resetToDefault()
    model.discard()
    expect(calls).toEqual([])
    expect(model.getSnapshot().order).toEqual(['team', 'model', 'effort'])
    expect(model.getSnapshot().orderReset).toBe(false)
    expect(model.getSnapshot().dirty).toBe(false)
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

  it('团队默认值：未设置时按出厂默认（关）展示', () => {
    const { scope } = fakeScope()
    const snapshot = createSeatCardModel(scope).getSnapshot()
    expect(snapshot.team).toBe(false)
    expect(snapshot.committedTeam).toBe(false)
    expect(snapshot.teamOverridden).toBe(false)
    expect(snapshot.teamDirty).toBe(false)
  })

  it('团队默认值：设置里为 true 时展示为开，且不算脏', () => {
    const { scope } = fakeScope({
      defaultTeam: true,
      user: { defaultTeam: true },
    })
    const snapshot = createSeatCardModel(scope).getSnapshot()
    expect(snapshot.team).toBe(true)
    expect(snapshot.teamOverridden).toBe(true)
    expect(snapshot.dirty).toBe(false)
  })

  it('setTeam 只改暂存态并置 teamDirty（顺序字段不受影响）', () => {
    const { scope } = fakeScope()
    const model = createSeatCardModel(scope)
    model.setTeam(true)
    const snapshot = model.getSnapshot()
    expect(snapshot.team).toBe(true)
    expect(snapshot.committedTeam).toBe(false)
    expect(snapshot.teamDirty).toBe(true)
    expect(snapshot.orderDirty).toBe(false)
    expect(snapshot.dirty).toBe(true)
  })

  it('setTeam 改回原值后不再算脏', () => {
    const { scope } = fakeScope()
    const model = createSeatCardModel(scope)
    model.setTeam(true)
    model.setTeam(false)
    expect(model.getSnapshot().dirty).toBe(false)
  })

  it('两个字段同时改动时，单次 mutate 只写真正改过的字段并携带 revision', async () => {
    const { scope, calls, batches, revisions } = fakeScope({ revision: 12 })
    const model = createSeatCardModel(scope)
    model.move(0, 1)
    model.setTeam(true)
    await model.save()
    expect(batches).toHaveLength(1)
    expect(revisions).toEqual([12])
    expect(calls).toEqual([
      { field: 'order', value: ['effort', 'model', 'team'] },
      { field: 'defaultTeam', value: true },
    ])
    const snapshot = model.getSnapshot()
    expect(snapshot.status).toBe('saved')
    expect(snapshot.dirty).toBe(false)
    expect(snapshot.team).toBe(true)
  })

  it('只改团队默认值时，保存不重复写 order', async () => {
    const { scope, calls } = fakeScope()
    const model = createSeatCardModel(scope)
    model.setTeam(true)
    await model.save()
    expect(calls).toEqual([{ field: 'defaultTeam', value: true }])
  })

  it('恢复团队默认只暂存，保存时才 unset', async () => {
    const { scope, calls } = fakeScope({
      defaultTeam: true,
      user: { defaultTeam: true },
    })
    const model = createSeatCardModel(scope)
    expect(model.getSnapshot().teamOverridden).toBe(true)
    model.resetTeam()
    expect(calls).toEqual([])
    expect(model.getSnapshot().team).toBe(false)
    expect(model.getSnapshot().teamReset).toBe(true)
    expect(model.getSnapshot().dirty).toBe(true)
    await model.save()
    expect(calls).toEqual([{ field: 'defaultTeam' }])
    expect(model.getSnapshot().team).toBe(false)
    expect(model.getSnapshot().teamOverridden).toBe(false)
    expect(model.getSnapshot().teamReset).toBe(false)
    expect(model.getSnapshot().dirty).toBe(false)
  })

  it('不可写时 setTeam 无效', () => {
    const { scope } = fakeScope({ writable: false })
    const model = createSeatCardModel(scope)
    model.setTeam(true)
    expect(model.getSnapshot().team).toBe(false)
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
