import { describe, expect, it } from 'vitest'
import { createCardModel } from '../src/client/card-model.js'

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
    subscribe: (listener: () => void) => { listeners.add(listener); return () => { listeners.delete(listener) } },
    set: async (field: string, value: unknown) => {
      if (options.reject === true) throw new Error('rejected')
      calls.push([field, value])
    },
  }
  return { state, calls, scope, publish: () => { for (const l of listeners) l() } }
}

describe('createCardModel', () => {
  it('ready 时从 value 初始化 staged 状态', () => {
    const f = fakeScope({ value: { enabled: false, phrases: ['摸鱼中', '划水中'] } })
    const model = createCardModel(f.scope)
    const snap = model.getSnapshot()
    expect(snap.ready).toBe(true)
    expect(snap.enabled).toBe(false)
    expect(snap.phrasesText).toBe('摸鱼中\n划水中')
  })

  it('loading → ready 过渡后 seed 一次', () => {
    const f = fakeScope({ status: 'loading' })
    const model = createCardModel(f.scope)
    expect(model.getSnapshot().ready).toBe(false)
    f.state.status = 'ready'
    f.state.value = { enabled: true, phrases: ['深度睡眠中'] }
    model.subscribe(() => {})
    f.publish()
    expect(model.getSnapshot().ready).toBe(true)
    expect(model.getSnapshot().phrasesText).toBe('深度睡眠中')
  })

  it('overridden 标记来自 user 层字段 presence', () => {
    const f = fakeScope({ value: { enabled: false, phrases: [] }, user: { enabled: false } })
    const snap = createCardModel(f.scope).getSnapshot()
    expect(snap.enabledOverridden).toBe(true)
    expect(snap.phrasesOverridden).toBe(false)
  })

  it('save 按序写 enabled 与 parse 后的 phrases；成功后状态为 saved', async () => {
    const f = fakeScope()
    const model = createCardModel(f.scope)
    model.setEnabled(false)
    model.setPhrasesText(' 摸鱼中 \n\n划水中')
    await model.save()
    expect(f.calls).toEqual([['enabled', false], ['phrases', ['摸鱼中', '划水中']]])
    expect(model.getSnapshot().status).toBe('saved')
  })

  it('save 失败 → status error，staged 保留', async () => {
    const f = fakeScope({ reject: true })
    const model = createCardModel(f.scope)
    model.setPhrasesText('深度睡眠中')
    await model.save()
    expect(model.getSnapshot().status).toBe('error')
    expect(model.getSnapshot().phrasesText).toBe('深度睡眠中')
  })

  it('reset 恢复默认 staged（enabled=true, phrasesText 空）', () => {
    const f = fakeScope({ value: { enabled: false, phrases: ['a'] } })
    const model = createCardModel(f.scope)
    model.reset()
    const snap = model.getSnapshot()
    expect(snap.enabled).toBe(true)
    expect(snap.phrasesText).toBe('')
  })

  it('scope 挂载即 ready 时，后续 publish 不覆盖 staged 草稿（回归）', () => {
    const f = fakeScope({ value: { enabled: true, phrases: ['a'] } })
    const model = createCardModel(f.scope)
    model.subscribe(() => {})
    model.setPhrasesText('b')
    f.publish() // 模拟保存结算/失败重读后的 scope publish
    expect(model.getSnapshot().phrasesText).toBe('b')
  })

  it('discard 丢弃 staged 并恢复 scope 值', () => {
    const f = fakeScope({ value: { enabled: false, phrases: ['深度睡眠中'] } })
    const model = createCardModel(f.scope)
    model.setEnabled(true)
    model.setPhrasesText('自定义')
    model.discard()
    const snap = model.getSnapshot()
    expect(snap.enabled).toBe(false)
    expect(snap.phrasesText).toBe('深度睡眠中')
  })
})
