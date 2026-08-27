import { describe, expect, it } from 'vitest'
import { createCardModel, DEFAULT_EXCLUDE } from '../src/client/card-model.js'
import { FAST_REJECT_PRESET } from '../src/client/fast-reject.js'

interface FakeScopeOptions {
  status?: string
  value?: unknown
  user?: unknown
  writable?: boolean
  reject?: boolean
}

function fakeScope(options: FakeScopeOptions = {}) {
  const state = {
    status: options.status ?? 'ready',
    writable: options.writable ?? true,
    value: options.value ?? {},
    user: options.user ?? {},
  }
  const listeners = new Set<() => void>()
  const calls: Array<[string, unknown]> = []
  const scope = {
    getSnapshot: () => ({ ...state }),
    subscribe: (listener: () => void) => {
      listeners.add(listener)
      return () => {
        listeners.delete(listener)
      }
    },
    set: async (field: string, value: unknown) => {
      if (options.reject === true) throw new Error('rejected')
      calls.push([field, value])
    },
  }
  return {
    state,
    calls,
    scope,
    publish: () => {
      for (const l of listeners) l()
    },
  }
}

describe('createCardModel (at-file)', () => {
  it('ready 时从 value 初始化 staged 状态，dirty=false', () => {
    const f = fakeScope({ value: { enabled: false, exclude: ['node_modules', 'dist'] } })
    const model = createCardModel(f.scope)
    const snap = model.getSnapshot()
    expect(snap.ready).toBe(true)
    expect(snap.enabled).toBe(false)
    expect(snap.excludeText).toBe('node_modules\ndist')
    expect(snap.dirty).toBe(false)
  })

  it('loading → ready 过渡后 seed 一次', () => {
    const f = fakeScope({ status: 'loading' })
    const model = createCardModel(f.scope)
    expect(model.getSnapshot().ready).toBe(false)
    f.state.status = 'ready'
    f.state.value = { enabled: true, exclude: ['node_modules'] }
    model.subscribe(() => {})
    f.publish()
    expect(model.getSnapshot().ready).toBe(true)
    expect(model.getSnapshot().excludeText).toBe('node_modules')
    expect(model.getSnapshot().dirty).toBe(false)
  })

  it('overridden 标记来自 user 层字段 presence', () => {
    const f = fakeScope({ value: { enabled: true, exclude: [] }, user: { exclude: ['x'] } })
    const snap = createCardModel(f.scope).getSnapshot()
    expect(snap.enabledOverridden).toBe(false)
    expect(snap.excludeOverridden).toBe(true)
  })

  it('编辑后 dirty=true；保存成功 → dirty=false 且 staged 规范化', async () => {
    const f = fakeScope()
    const model = createCardModel(f.scope)
    model.setEnabled(false)
    model.setExcludeText(' node_modules \n\n dist ')
    expect(model.getSnapshot().dirty).toBe(true)
    await model.save()
    expect(f.calls).toEqual([
      ['enabled', false],
      ['includeDirs', true],
      ['exclude', ['node_modules', 'dist']],
      ['fastReject', FAST_REJECT_PRESET],
    ])
    const snap = model.getSnapshot()
    expect(snap.status).toBe('saved')
    expect(snap.excludeText).toBe('node_modules\ndist')
    expect(snap.dirty).toBe(false)
  })

  it('save 失败 → status error，dirty 保持，staged 保留', async () => {
    const f = fakeScope({ reject: true })
    const model = createCardModel(f.scope)
    model.setExcludeText('node_modules')
    await model.save()
    expect(model.getSnapshot().status).toBe('error')
    expect(model.getSnapshot().excludeText).toBe('node_modules')
    expect(model.getSnapshot().dirty).toBe(true)
  })

  it('reset 恢复默认 staged（enabled=true, exclude=默认清单）', () => {
    const f = fakeScope({ value: { enabled: false, exclude: ['custom'] } })
    const model = createCardModel(f.scope)
    model.reset()
    const snap = model.getSnapshot()
    expect(snap.enabled).toBe(true)
    expect(snap.excludeText).toBe(DEFAULT_EXCLUDE.join('\n'))
    expect(snap.dirty).toBe(true)
  })

  it('resetEnabled / resetExclude 只重置对应字段', () => {
    const f = fakeScope({ value: { enabled: false, exclude: ['a'] } })
    const model = createCardModel(f.scope)
    model.resetEnabled()
    expect(model.getSnapshot().enabled).toBe(true)
    expect(model.getSnapshot().excludeText).toBe('a')
    model.discard()
    model.resetExclude()
    expect(model.getSnapshot().enabled).toBe(false)
    expect(model.getSnapshot().excludeText).toBe(DEFAULT_EXCLUDE.join('\n'))
  })

  it('includeDirs 默认 true，可切换并随 save 写入', async () => {
    const f = fakeScope()
    const model = createCardModel(f.scope)
    expect(model.getSnapshot().includeDirs).toBe(true)
    model.setIncludeDirs(false)
    expect(model.getSnapshot().dirty).toBe(true)
    await model.save()
    expect(f.calls).toEqual([
      ['enabled', true],
      ['includeDirs', false],
      ['exclude', []],
      ['fastReject', FAST_REJECT_PRESET],
    ])
    expect(model.getSnapshot().includeDirs).toBe(false)
    expect(model.getSnapshot().dirty).toBe(false)
  })

  it('includeDirs overridden 标记与 resetIncludeDirs', () => {
    const f = fakeScope({ user: { includeDirs: false } })
    const model = createCardModel(f.scope)
    expect(model.getSnapshot().includeDirs).toBe(true)
    expect(model.getSnapshot().includeDirsOverridden).toBe(true)
    const f2 = fakeScope({ value: { includeDirs: false } })
    const model2 = createCardModel(f2.scope)
    model2.resetIncludeDirs()
    expect(model2.getSnapshot().includeDirs).toBe(true)
    expect(model2.getSnapshot().dirty).toBe(true)
  })

  it('scope 挂载即 ready 时，后续 publish 不覆盖 staged 草稿（回归）', () => {
    const f = fakeScope({ value: { enabled: true, exclude: ['a'] } })
    const model = createCardModel(f.scope)
    model.subscribe(() => {})
    model.setExcludeText('b')
    f.publish()
    expect(model.getSnapshot().excludeText).toBe('b')
  })

  it('外部 scope 变更 publish → baseline 刷新、dirty 重算，staged 保留', () => {
    const f = fakeScope({ value: { enabled: true, exclude: ['a'] } })
    const model = createCardModel(f.scope)
    model.subscribe(() => {})
    model.setExcludeText('b')
    f.state.value = { enabled: true, exclude: ['a', 'c'] }
    f.publish()
    expect(model.getSnapshot().excludeText).toBe('b')
    expect(model.getSnapshot().dirty).toBe(true)
    f.state.value = { enabled: true, exclude: ['b'] }
    f.publish()
    expect(model.getSnapshot().dirty).toBe(false)
  })

  it('discard 丢弃 staged 并恢复 scope 值，dirty=false', () => {
    const f = fakeScope({ value: { enabled: false, exclude: ['node_modules'] } })
    const model = createCardModel(f.scope)
    model.setEnabled(true)
    model.setExcludeText('自定义')
    model.discard()
    const snap = model.getSnapshot()
    expect(snap.enabled).toBe(false)
    expect(snap.excludeText).toBe('node_modules')
    expect(snap.dirty).toBe(false)
  })
})

describe('card model fastReject', () => {
  const FR_VALUE = {
    enabled: true,
    includeDirs: true,
    exclude: ['node_modules'],
    fastReject: {
      cjkProse: { enabled: true, minLength: 12, dotExempt: true, slashExempt: true },
      invalidChar: { enabled: true },
      indexFastMiss: { enabled: true },
      segmentFastMiss: { enabled: true },
      emptyQuery: 'require-input',
    },
  }

  it('falls back to preset when fastReject missing', () => {
    const f = fakeScope({ value: { enabled: true, includeDirs: true, exclude: [] } })
    const model = createCardModel(f.scope)
    expect(model.getSnapshot().fastReject).toEqual(FAST_REJECT_PRESET)
  })

  it('stages partial patches and marks dirty', () => {
    const f = fakeScope({ value: FR_VALUE })
    const model = createCardModel(f.scope)
    expect(model.getSnapshot().dirty).toBe(false)
    model.setFastReject({ cjkProse: { minLength: 20 } })
    const snap = model.getSnapshot()
    expect(snap.fastReject.cjkProse.minLength).toBe(20)
    expect(snap.fastReject.cjkProse.enabled).toBe(true)
    expect(snap.fastRejectOverridden).toBe(false) // user 未覆盖
    expect(snap.dirty).toBe(true)
  })

  it('resetFastReject restores the preset', () => {
    const f = fakeScope({ value: FR_VALUE, user: { fastReject: true } })
    const model = createCardModel(f.scope)
    model.setFastReject({ indexFastMiss: { enabled: false } })
    model.resetFastReject()
    expect(model.getSnapshot().fastReject).toEqual(FAST_REJECT_PRESET)
  })

  it('save writes the whole fastReject object', async () => {
    const f = fakeScope({ value: FR_VALUE })
    const model = createCardModel(f.scope)
    model.setFastReject({ invalidChar: { enabled: false } })
    await model.save()
    const write = f.calls.find(([field]) => field === 'fastReject')
    expect(write?.[1]).toEqual({ ...FR_VALUE.fastReject, invalidChar: { enabled: false } })
  })

  it('stages segmentFastMiss and emptyQuery patches', () => {
    const f = fakeScope({ value: FR_VALUE })
    const model = createCardModel(f.scope)
    model.setFastReject({ segmentFastMiss: { enabled: false }, emptyQuery: 'show-all' })
    const snap = model.getSnapshot()
    expect(snap.fastReject.segmentFastMiss.enabled).toBe(false)
    expect(snap.fastReject.emptyQuery).toBe('show-all')
    expect(snap.fastReject.indexFastMiss.enabled).toBe(true) // 未触碰字段保持
    expect(snap.dirty).toBe(true)
  })
})
