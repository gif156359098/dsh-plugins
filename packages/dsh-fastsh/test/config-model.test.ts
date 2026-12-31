import { describe, expect, it } from 'vitest'
import {
  createConfigModel,
  type SettingsPathOp,
  type SettingsScopeLike,
} from '../src/client/config-model.js'

interface FakeScope extends SettingsScopeLike {
  ops: Array<{ ops: readonly SettingsPathOp[]; revision: number | undefined }>
  accept: boolean
  setValue(value: Record<string, unknown>, user?: Record<string, unknown>): void
}

function createFakeScope(
  initial: {
    value?: Record<string, unknown>
    user?: Record<string, unknown>
    writable?: boolean
    status?: string
    revision?: number
  } = {},
): FakeScope {
  let snapshot = {
    status: initial.status ?? 'ready',
    value: initial.value ?? {
      persistent: true,
      fastshPath: '',
      discoveryMode: 'eager',
      replaceOfficialTools: false,
      preserveOfficialBash: false,
      timeoutMs: 60000,
    },
    user: initial.user ?? {},
    base: {
      persistent: true,
      fastshPath: '',
      discoveryMode: 'eager',
      replaceOfficialTools: false,
      preserveOfficialBash: false,
      timeoutMs: 60000,
    },
    writable: initial.writable ?? true,
    revision: initial.revision ?? 7,
  }
  const listeners = new Set<() => void>()
  const scope: FakeScope = {
    ops: [],
    accept: true,
    getSnapshot: () => snapshot,
    subscribe: (listener) => {
      listeners.add(listener)
      return () => listeners.delete(listener)
    },
    async mutate(ops, revision) {
      scope.ops.push({ ops, revision })
      if (!scope.accept) return false
      const nextValue: Record<string, unknown> = { ...snapshot.value }
      const nextUser: Record<string, unknown> = { ...snapshot.user }
      for (const op of ops) {
        if (op.op === 'set') {
          nextValue[op.path[0]] = op.value
          nextUser[op.path[0]] = op.value
        } else {
          delete nextUser[op.path[0]]
          nextValue[op.path[0]] = (snapshot.base as Record<string, unknown>)[op.path[0]]
        }
      }
      snapshot = {
        ...snapshot,
        value: nextValue,
        user: nextUser,
        revision: (snapshot.revision ?? 0) + 1,
      }
      for (const listener of listeners) listener()
      return true
    },
    setValue(value, user = {}) {
      snapshot = { ...snapshot, value, user }
      for (const listener of listeners) listener()
    },
  }
  return scope
}

describe('createConfigModel', () => {
  it('默认快照来自 settings value', () => {
    const model = createConfigModel(createFakeScope())
    const snap = model.getSnapshot()
    expect(snap.ready).toBe(true)
    expect(snap.writable).toBe(true)
    expect(snap.dirty).toBe(false)
    expect(snap.values).toEqual({
      persistent: true,
      fastshPath: '',
      discoveryMode: 'eager',
      replaceOfficialTools: false,
      preserveOfficialBash: false,
      timeoutMs: 60000,
    })
    expect(snap.texts).toEqual({ fastshPath: '', timeoutMs: '60000' })
    expect(snap.invalid.timeoutMs).toBe(false)
  })

  it('修改 persistent 后 dirty，保存只提交变化的字段并带 revision', async () => {
    const scope = createFakeScope({ revision: 11 })
    const model = createConfigModel(scope)
    model.setPersistent(false)
    expect(model.getSnapshot().dirty).toBe(true)
    expect(model.getSnapshot().values.persistent).toBe(false)
    await model.save()
    expect(scope.ops).toHaveLength(1)
    expect(scope.ops[0].revision).toBe(11)
    expect(scope.ops[0].ops).toEqual([{ op: 'set', path: ['persistent'], value: false }])
    expect(model.getSnapshot().dirty).toBe(false)
    expect(model.getSnapshot().status).toBe('saved')
  })

  it('改回原值后 dirty 为 false，不提交', async () => {
    const scope = createFakeScope()
    const model = createConfigModel(scope)
    model.setPersistent(false)
    model.setPersistent(true)
    expect(model.getSnapshot().dirty).toBe(false)
    await model.save()
    expect(scope.ops).toHaveLength(0)
  })

  it('timeoutMs 非法时 invalid=true 且 save 不提交', async () => {
    const scope = createFakeScope()
    const model = createConfigModel(scope)
    model.setText('timeoutMs', 'abc')
    expect(model.getSnapshot().invalid.timeoutMs).toBe(true)
    expect(model.getSnapshot().texts.timeoutMs).toBe('abc')
    await model.save()
    expect(scope.ops).toHaveLength(0)
    model.setText('timeoutMs', '999999999')
    expect(model.getSnapshot().invalid.timeoutMs).toBe(true)
    model.setText('timeoutMs', '1500')
    expect(model.getSnapshot().invalid.timeoutMs).toBe(false)
    await model.save()
    expect(scope.ops[0].ops).toEqual([{ op: 'set', path: ['timeoutMs'], value: 1500 }])
  })

  it('discoveryMode 与 fastshPath 暂存并提交', async () => {
    const scope = createFakeScope()
    const model = createConfigModel(scope)
    model.setDiscoveryMode('on-demand')
    model.setText('fastshPath', 'C:\\tools\\fastsh.exe')
    expect(model.getSnapshot().values.discoveryMode).toBe('on-demand')
    expect(model.getSnapshot().texts.fastshPath).toBe('C:\\tools\\fastsh.exe')
    await model.save()
    expect(scope.ops[0].ops).toEqual([
      { op: 'set', path: ['fastshPath'], value: 'C:\\tools\\fastsh.exe' },
      { op: 'set', path: ['discoveryMode'], value: 'on-demand' },
    ])
  })

  it('reset 已覆盖字段生成 unset，未覆盖字段仅清暂存', async () => {
    const scope = createFakeScope({
      user: { timeoutMs: 5000 },
      value: {
        persistent: true,
        fastshPath: '',
        discoveryMode: 'eager',
        replaceOfficialTools: false,
        preserveOfficialBash: false,
        timeoutMs: 5000,
      },
    })
    const model = createConfigModel(scope)
    expect(model.getSnapshot().overridden.timeoutMs).toBe(true)
    model.reset('timeoutMs')
    expect(model.getSnapshot().texts.timeoutMs).toBe('60000')
    expect(model.getSnapshot().overridden.timeoutMs).toBe(false)
    await model.save()
    expect(scope.ops[0].ops).toEqual([{ op: 'unset', path: ['timeoutMs'] }])
    const scope2 = createFakeScope()
    const model2 = createConfigModel(scope2)
    model2.setText('fastshPath', 'x')
    model2.reset('fastshPath')
    expect(model2.getSnapshot().texts.fastshPath).toBe('')
    expect(model2.getSnapshot().dirty).toBe(false)
  })

  it('replaceOfficialTools 开关暂存并提交 set 操作', async () => {
    const scope = createFakeScope()
    const model = createConfigModel(scope)
    model.setReplaceOfficialTools(true)
    expect(model.getSnapshot().values.replaceOfficialTools).toBe(true)
    expect(model.getSnapshot().dirty).toBe(true)
    await model.save()
    expect(scope.ops[0].ops).toEqual([{ op: 'set', path: ['replaceOfficialTools'], value: true }])
    expect(model.getSnapshot().dirty).toBe(false)
  })

  it('preserveOfficialBash 开关暂存并提交 set 操作', async () => {
    const scope = createFakeScope()
    const model = createConfigModel(scope)
    model.setPreserveOfficialBash(true)
    expect(model.getSnapshot().values.preserveOfficialBash).toBe(true)
    expect(model.getSnapshot().dirty).toBe(true)
    await model.save()
    expect(scope.ops[0].ops).toEqual([{ op: 'set', path: ['preserveOfficialBash'], value: true }])
    expect(model.getSnapshot().dirty).toBe(false)
  })

  it('mutate 被拒绝时保留暂存并报 error；discard 丢弃暂存', async () => {
    const scope = createFakeScope()
    scope.accept = false
    const model = createConfigModel(scope)
    model.setPersistent(false)
    await model.save()
    expect(model.getSnapshot().status).toBe('error')
    expect(model.getSnapshot().dirty).toBe(true)
    expect(model.getSnapshot().values.persistent).toBe(false)
    model.discard()
    expect(model.getSnapshot().dirty).toBe(false)
    expect(model.getSnapshot().status).toBe('')
    expect(model.getSnapshot().values.persistent).toBe(true)
  })

  it('只读或未就绪时不写入', async () => {
    const scope = createFakeScope({ writable: false })
    const model = createConfigModel(scope)
    model.setPersistent(false)
    await model.save()
    expect(scope.ops).toHaveLength(0)
    const scope2 = createFakeScope({ status: 'loading' })
    const model2 = createConfigModel(scope2)
    expect(model2.getSnapshot().ready).toBe(false)
  })
})
