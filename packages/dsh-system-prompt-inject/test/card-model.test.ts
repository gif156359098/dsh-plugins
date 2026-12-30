import { describe, expect, it } from 'vitest'
import {
  createCardModel,
  type SettingsPathOp,
  type SettingsScopeLike,
} from '../src/client/card-model.js'

interface FakeScopeOptions {
  value?: Record<string, unknown>
  writable?: boolean
  revision?: number
}

function fakeScope(options: FakeScopeOptions = {}) {
  const state = {
    status: 'ready',
    writable: options.writable ?? true,
    value: options.value ?? {},
    revision: options.revision ?? 3,
  }
  const listeners = new Set<() => void>()
  const calls: Array<{ ops: readonly SettingsPathOp[]; revision?: number }> = []
  const behavior = { accept: true, fail: false }
  const scope: SettingsScopeLike = {
    getSnapshot: () => ({ ...state }),
    subscribe: (listener) => {
      listeners.add(listener)
      return () => {
        listeners.delete(listener)
      }
    },
    mutate: async (ops, revision) => {
      calls.push({ ops, revision })
      if (behavior.fail) throw new Error('boom')
      return behavior.accept
    },
  }
  const publish = (patch: Partial<typeof state>): void => {
    Object.assign(state, patch)
    for (const listener of listeners) listener()
  }
  return { scope, state, calls, behavior, publish }
}

describe('createCardModel', () => {
  it('未编辑时使用 schema 默认值，dirty 为 false', () => {
    const { scope } = fakeScope()
    const snap = createCardModel(scope).getSnapshot()
    expect(snap).toMatchObject({
      ready: true,
      writable: true,
      enabled: true,
      text: '',
      position: 'append',
      scopeMode: 'all',
      presets: [],
      modelsText: '',
      dirty: false,
      status: '',
    })
  })

  it('保存只提交变化字段，带 revision；成功后清空暂存', async () => {
    const { scope, calls, publish } = fakeScope({ value: { enabled: true, text: 'old' } })
    const model = createCardModel(scope)
    const off = model.subscribe(() => {})
    model.setText('new')
    expect(model.getSnapshot().dirty).toBe(true)
    await model.save()
    expect(calls).toEqual([{ ops: [{ op: 'set', path: ['text'], value: 'new' }], revision: 3 }])
    expect(model.getSnapshot().status).toBe('saved')
    expect(model.getSnapshot().dirty).toBe(false)
    publish({ value: { enabled: true, text: 'new' } })
    expect(model.getSnapshot().text).toBe('new')
    expect(model.getSnapshot().dirty).toBe(false)
    off()
  })

  it('编辑回已提交的值时 dirty 回到 false', () => {
    const { scope } = fakeScope({ value: { text: 'old' } })
    const model = createCardModel(scope)
    model.setText('new')
    expect(model.getSnapshot().dirty).toBe(true)
    model.setText('old')
    expect(model.getSnapshot().dirty).toBe(false)
  })

  it('mutate 被拒绝时保留暂存并标记 error；再次编辑清除 error', async () => {
    const { scope, behavior } = fakeScope()
    behavior.accept = false
    const model = createCardModel(scope)
    model.setText('draft')
    await model.save()
    expect(model.getSnapshot().status).toBe('error')
    expect(model.getSnapshot().text).toBe('draft')
    expect(model.getSnapshot().dirty).toBe(true)
    model.setText('draft 2')
    expect(model.getSnapshot().status).toBe('')
  })

  it('mutate 抛错时标记 error 且不崩溃', async () => {
    const { scope, behavior } = fakeScope()
    behavior.fail = true
    const model = createCardModel(scope)
    model.setEnabled(false)
    await model.save()
    expect(model.getSnapshot().status).toBe('error')
    expect(model.getSnapshot().enabled).toBe(false)
  })

  it('togglePreset 增删预设；discard 丢弃全部暂存', () => {
    const { scope } = fakeScope()
    const model = createCardModel(scope)
    model.togglePreset('ptc')
    model.togglePreset('chat')
    expect(model.getSnapshot().presets).toEqual(['ptc', 'chat'])
    model.togglePreset('ptc')
    expect(model.getSnapshot().presets).toEqual(['chat'])
    model.discard()
    expect(model.getSnapshot().presets).toEqual([])
    expect(model.getSnapshot().dirty).toBe(false)
  })

  it('模型文本按换行/逗号解析成数组后比较，未变化不产生写入', async () => {
    const { scope, calls } = fakeScope({ value: { models: ['deepseek-chat'] } })
    const model = createCardModel(scope)
    expect(model.getSnapshot().modelsText).toBe('deepseek-chat')
    model.setModelsText('deepseek-chat, deepseek-chat')
    expect(model.getSnapshot().dirty).toBe(false)
    model.setModelsText('deepseek-chat\nopenai/gpt-5')
    await model.save()
    expect(calls[0].ops).toEqual([
      { op: 'set', path: ['models'], value: ['deepseek-chat', 'openai/gpt-5'] },
    ])
  })

  it('只读或未就绪时 save 不发起写入', async () => {
    const readOnly = fakeScope({ writable: false })
    const m1 = createCardModel(readOnly.scope)
    m1.setText('x')
    await m1.save()
    expect(readOnly.calls).toHaveLength(0)
    const notReady = fakeScope()
    notReady.state.status = 'loading'
    const m2 = createCardModel(notReady.scope)
    m2.setText('x')
    await m2.save()
    expect(notReady.calls).toHaveLength(0)
  })

  it('外部设置发布后订阅者收到通知，未编辑字段跟随外部值', () => {
    const { scope, publish } = fakeScope({ value: { text: 'a' } })
    const model = createCardModel(scope)
    let notified = 0
    const off = model.subscribe(() => {
      notified += 1
    })
    publish({ value: { text: 'b' } })
    expect(notified).toBe(1)
    expect(model.getSnapshot().text).toBe('b')
    off()
  })
})
