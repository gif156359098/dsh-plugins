import { describe, expect, it } from 'vitest'
import { createConfigModel, type SettingsPathOp } from '../src/client/config-model.js'

interface FakeScopeOptions {
  status?: string
  value?: unknown
  user?: unknown
  base?: unknown
  revision?: number
  writable?: boolean
  refuse?: boolean
  reject?: boolean
}

function fakeScope(options: FakeScopeOptions = {}) {
  const state = {
    status: options.status ?? 'ready',
    writable: options.writable ?? true,
    value: options.value ?? {},
    user: options.user ?? {},
    base: options.base,
    revision: options.revision ?? 1,
  }
  const listeners = new Set<() => void>()
  const batches: SettingsPathOp[][] = []
  const revisions: Array<number | undefined> = []
  const scope = {
    getSnapshot: () => ({ ...state }),
    subscribe: (listener: () => void) => {
      listeners.add(listener)
      return () => {
        listeners.delete(listener)
      }
    },
    mutate: async (ops: readonly SettingsPathOp[], expectedRevision?: number) => {
      batches.push([...ops])
      revisions.push(expectedRevision)
      if (options.reject === true) throw new Error('rejected')
      if (options.refuse === true) return false
      const value = { ...(state.value as Record<string, unknown>) }
      const user = { ...(state.user as Record<string, unknown>) }
      for (const op of ops) {
        const field = op.path[0]!
        if (op.op === 'set') {
          value[field] = op.value
          user[field] = op.value
        } else {
          delete value[field]
          delete user[field]
        }
      }
      state.value = value
      state.user = user
      for (const listener of listeners) listener()
      return true
    },
  }
  return {
    state,
    scope,
    batches,
    revisions,
    publish: () => {
      for (const listener of listeners) listener()
    },
  }
}

describe('createConfigModel', () => {
  it('默认三个开关都为 true，且初始 clean', () => {
    const f = fakeScope()
    const model = createConfigModel(f.scope)
    const snap = model.getSnapshot()
    expect(snap.ready).toBe(true)
    expect(snap.values).toEqual({ autoClassify: true, showTags: true, showRowMenu: true })
    expect(snap.overridden).toEqual({
      autoClassify: false,
      showTags: false,
      showRowMenu: false,
    })
    expect(snap.dirty).toBe(false)
  })

  it('只保存真正变化的字段，并携带首次暂存时的 revision', async () => {
    const f = fakeScope({ revision: 7 })
    const model = createConfigModel(f.scope)
    model.set('showTags', false)
    expect(model.getSnapshot().values.showTags).toBe(false)
    expect(model.getSnapshot().dirty).toBe(true)
    await model.save()
    expect(f.batches).toEqual([[{ op: 'set', path: ['showTags'], value: false }]])
    expect(f.revisions).toEqual([7])
    expect(model.getSnapshot().status).toBe('saved')
    expect(model.getSnapshot().dirty).toBe(false)
  })

  it('改回原值即 clean，保存不发请求', async () => {
    const f = fakeScope()
    const model = createConfigModel(f.scope)
    model.set('showRowMenu', false)
    expect(model.getSnapshot().dirty).toBe(true)
    model.set('showRowMenu', true)
    expect(model.getSnapshot().dirty).toBe(false)
    await model.save()
    expect(f.batches).toEqual([])
    expect(model.getSnapshot().status).toBe('')
  })

  it('多个字段一次提交，且只包含暂存字段', async () => {
    const f = fakeScope({
      value: { autoClassify: false, showTags: true, showRowMenu: true },
      user: { autoClassify: false },
    })
    const model = createConfigModel(f.scope)
    model.set('autoClassify', true)
    model.set('showRowMenu', false)
    await model.save()
    expect(f.batches).toEqual([
      [
        { op: 'set', path: ['autoClassify'], value: true },
        { op: 'set', path: ['showRowMenu'], value: false },
      ],
    ])
    expect(f.batches[0]!.some((op) => op.path[0] === 'showTags')).toBe(false)
  })

  it('外部 publish 刷新未暂存字段，但保留草稿', () => {
    const f = fakeScope({ value: { autoClassify: true, showTags: true } })
    const model = createConfigModel(f.scope)
    model.subscribe(() => {})
    model.set('showTags', false)
    f.state.value = { autoClassify: false, showTags: true }
    f.publish()
    const snap = model.getSnapshot()
    expect(snap.values.autoClassify).toBe(false)
    expect(snap.values.showTags).toBe(false)
    expect(snap.dirty).toBe(true)
  })

  it('discard 丢弃草稿并恢复 scope 值', () => {
    const f = fakeScope({ value: { showTags: true } })
    const model = createConfigModel(f.scope)
    model.set('showTags', false)
    model.discard()
    expect(model.getSnapshot().values.showTags).toBe(true)
    expect(model.getSnapshot().dirty).toBe(false)
  })

  it('保存被拒绝 → error，草稿保留；再次编辑清除失败态', async () => {
    const f = fakeScope({ refuse: true })
    const model = createConfigModel(f.scope)
    model.set('showTags', false)
    await model.save()
    expect(model.getSnapshot().status).toBe('error')
    expect(model.getSnapshot().values.showTags).toBe(false)
    model.set('showTags', true)
    expect(model.getSnapshot().status).toBe('')
  })

  it('不可写时 save 不发请求', async () => {
    const f = fakeScope({ writable: false })
    const model = createConfigModel(f.scope)
    model.set('showTags', false)
    await model.save()
    expect(f.batches).toEqual([])
  })
})
