import { describe, expect, it } from 'vitest'
import {
  createCardModel,
  DEFAULT_REFRESH_INTERVAL,
  type SettingsPathOp,
} from '../src/client/card-model.js'
import { DEFAULT_PHRASES_EN, DEFAULT_PHRASES_ZH } from '../src/client/phrases.js'

interface FakeScopeOptions {
  status?: string
  value?: unknown
  user?: unknown
  base?: unknown
  revision?: number
  writable?: boolean
  /** mutate 拒绝（host 拒收，resolve false）而非传输失败。 */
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
  const calls: Array<[string, unknown]> = []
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
    // 0.1.7-alpha.1：写入面从逐字段 set(field, value) 换成 ConfigForm.mutate(ops)
    // （一次 revision 栅栏的原子提交；host 拒绝 resolve false，传输失败才 reject）。
    // 接受后像宿主一样更新 value/user，使保存后的 dirty 能按真实基线回落。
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
          calls.push([field, op.value])
          value[field] = op.value
          user[field] = op.value
        } else {
          calls.push([field, undefined])
          delete value[field]
          delete user[field]
        }
      }
      state.value = value
      state.user = user
      for (const l of listeners) l()
      return true
    },
  }
  return {
    state,
    calls,
    batches,
    revisions,
    scope,
    publish: () => {
      for (const l of listeners) l()
    },
  }
}

describe('createCardModel', () => {
  it('ready 时从 value 初始化 staged 状态，dirty=false', () => {
    const f = fakeScope({ value: { enabled: false, phrases: ['摸鱼中', '划水中'] } })
    const model = createCardModel(f.scope)
    const snap = model.getSnapshot()
    expect(snap.ready).toBe(true)
    expect(snap.enabled).toBe(false)
    expect(snap.phrasesText).toBe('摸鱼中\n划水中')
    expect(snap.dirty).toBe(false)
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
    expect(model.getSnapshot().dirty).toBe(false)
  })

  it('overridden 标记来自 user 层字段 presence', () => {
    const f = fakeScope({ value: { enabled: false, phrases: [] }, user: { enabled: false } })
    const snap = createCardModel(f.scope).getSnapshot()
    expect(snap.enabledOverridden).toBe(true)
    expect(snap.phrasesOverridden).toBe(false)
  })

  it('编辑后 dirty=true；保存成功 → dirty=false 且 staged 规范化', async () => {
    const f = fakeScope()
    const model = createCardModel(f.scope)
    expect(model.getSnapshot().dirty).toBe(false)
    model.setEnabled(false)
    model.setPhrasesText(' 摸鱼中 \n\n划水中')
    expect(model.getSnapshot().dirty).toBe(true)
    await model.save()
    expect(f.calls).toEqual([
      ['enabled', false],
      ['phrases', ['摸鱼中', '划水中']],
    ])
    const snap = model.getSnapshot()
    expect(snap.status).toBe('saved')
    expect(snap.phrasesText).toBe('摸鱼中\n划水中')
    expect(snap.dirty).toBe(false)
  })

  it('保存携带首次暂存时的 revision，且所有字段一次提交', async () => {
    const f = fakeScope({ revision: 7 })
    const model = createCardModel(f.scope)
    model.setEnabled(false)
    model.setPhrasesText('摸鱼中')
    await model.save()
    expect(f.revisions).toEqual([7])
    expect(f.batches).toEqual([
      [
        { op: 'set', path: ['enabled'], value: false },
        { op: 'set', path: ['phrases'], value: ['摸鱼中'] },
      ],
    ])
  })

  it('编辑后改回原值 → dirty=false，save 不发请求', async () => {
    const f = fakeScope({ value: { enabled: false, phrases: ['a'] } })
    const model = createCardModel(f.scope)
    model.setEnabled(true)
    model.setEnabled(false)
    expect(model.getSnapshot().dirty).toBe(false)
    await model.save()
    expect(f.calls).toEqual([])
    expect(f.batches).toEqual([])
  })

  it('save 失败 → status error，dirty 保持，staged 保留', async () => {
    const f = fakeScope({ reject: true })
    const model = createCardModel(f.scope)
    model.setPhrasesText('深度睡眠中')
    await model.save()
    expect(model.getSnapshot().status).toBe('error')
    expect(model.getSnapshot().phrasesText).toBe('深度睡眠中')
    expect(model.getSnapshot().dirty).toBe(true)
  })

  it('reset 暂存恢复默认，保存时 unset 覆盖字段', async () => {
    const f = fakeScope({
      value: { enabled: false, phrases: ['a'] },
      user: { enabled: false, phrases: ['a'] },
    })
    const model = createCardModel(f.scope)
    model.reset()
    const snap = model.getSnapshot()
    expect(snap.enabled).toBe(true)
    expect(snap.phrasesText).toBe(DEFAULT_PHRASES_ZH.join('\n'))
    expect(snap.usingBuiltinPhrases).toBe(true)
    expect(snap.dirty).toBe(true)
    expect(snap.enabledOverridden).toBe(false)
    expect(snap.phrasesOverridden).toBe(false)
    await model.save()
    expect(f.calls).toEqual([
      ['enabled', undefined],
      ['phrases', undefined],
    ])
    expect(model.getSnapshot().dirty).toBe(false)
  })

  it('resetEnabled / resetPhrases 只重置对应字段', () => {
    const f = fakeScope({
      value: { enabled: false, phrases: ['a'] },
      user: { enabled: false, phrases: ['a'] },
    })
    const model = createCardModel(f.scope)
    model.resetEnabled()
    expect(model.getSnapshot().enabled).toBe(true)
    expect(model.getSnapshot().phrasesText).toBe('a')
    expect(model.getSnapshot().dirty).toBe(true)
    model.discard()
    model.resetPhrases()
    expect(model.getSnapshot().enabled).toBe(false)
    expect(model.getSnapshot().phrasesText).toBe(DEFAULT_PHRASES_ZH.join('\n'))
    expect(model.getSnapshot().dirty).toBe(true)
  })

  it('scope 挂载即 ready 时，后续 publish 不覆盖 staged 草稿（回归）', () => {
    const f = fakeScope({ value: { enabled: true, phrases: ['a'] } })
    const model = createCardModel(f.scope)
    model.subscribe(() => {})
    model.setPhrasesText('b')
    f.publish() // 模拟保存结算/失败重读后的 scope publish
    expect(model.getSnapshot().phrasesText).toBe('b')
  })

  it('外部 scope 变更 publish → baseline 刷新、dirty 重算，staged 保留', () => {
    const f = fakeScope({ value: { enabled: true, phrases: ['a'] } })
    const model = createCardModel(f.scope)
    model.subscribe(() => {})
    model.setPhrasesText('b')
    expect(model.getSnapshot().dirty).toBe(true)
    f.state.value = { enabled: true, phrases: ['a', 'c'] }
    f.publish()
    expect(model.getSnapshot().phrasesText).toBe('b')
    expect(model.getSnapshot().dirty).toBe(true)
    // staged 恰好等于新 scope 值 → clean
    f.state.value = { enabled: true, phrases: ['b'] }
    f.publish()
    expect(model.getSnapshot().dirty).toBe(false)
  })

  it('discard 丢弃 staged 并恢复 scope 值，dirty=false', () => {
    const f = fakeScope({ value: { enabled: false, phrases: ['深度睡眠中'] } })
    const model = createCardModel(f.scope)
    model.setEnabled(true)
    model.setPhrasesText('自定义')
    model.discard()
    const snap = model.getSnapshot()
    expect(snap.enabled).toBe(false)
    expect(snap.phrasesText).toBe('深度睡眠中')
    expect(snap.dirty).toBe(false)
  })
})
describe('refreshInterval 字段', () => {
  it('初始 refreshIntervalText = 30（schema 默认）且 dirty=false', () => {
    const f = fakeScope()
    const snap = createCardModel(f.scope).getSnapshot()
    expect(snap.refreshIntervalText).toBe('30')
    expect(snap.refreshIntervalInvalid).toBe(false)
    expect(snap.dirty).toBe(false)
  })

  it('非法输入 → invalid=true，save 不写入', async () => {
    const f = fakeScope()
    const model = createCardModel(f.scope)
    model.setRefreshIntervalText('abc')
    expect(model.getSnapshot().refreshIntervalInvalid).toBe(true)
    await model.save()
    expect(f.calls).toEqual([])
    expect(model.getSnapshot().status).toBe('')
  })

  it('合法输入 → save 写入数字并规范化；dirty 回落', async () => {
    const f = fakeScope()
    const model = createCardModel(f.scope)
    model.setRefreshIntervalText(' 60 ')
    expect(model.getSnapshot().refreshIntervalInvalid).toBe(false)
    await model.save()
    expect(f.calls).toEqual([['refreshInterval', 60]])
    expect(model.getSnapshot().refreshIntervalText).toBe('60')
    expect(model.getSnapshot().dirty).toBe(false)
  })

  it('超出范围（3600 以上/负数）→ invalid', () => {
    const f = fakeScope()
    const model = createCardModel(f.scope)
    model.setRefreshIntervalText('3601')
    expect(model.getSnapshot().refreshIntervalInvalid).toBe(true)
    model.setRefreshIntervalText('-1')
    expect(model.getSnapshot().refreshIntervalInvalid).toBe(true)
    model.setRefreshIntervalText('3600')
    expect(model.getSnapshot().refreshIntervalInvalid).toBe(false)
  })

  it('reset / resetInterval → 恢复默认 30；intervalOverridden 来自 user 层', () => {
    const f = fakeScope({
      value: { enabled: true, phrases: [], refreshInterval: 60 },
      user: { refreshInterval: 60 },
    })
    const model = createCardModel(f.scope)
    expect(model.getSnapshot().intervalOverridden).toBe(true)
    model.setRefreshIntervalText('15')
    model.resetInterval()
    expect(model.getSnapshot().refreshIntervalText).toBe(String(DEFAULT_REFRESH_INTERVAL))
    model.setRefreshIntervalText('15')
    model.reset()
    expect(model.getSnapshot().refreshIntervalText).toBe(String(DEFAULT_REFRESH_INTERVAL))
  })
})
describe('空配置预填内置短语（Task 1 展示层）', () => {
  it('空配置 → phrasesText 显示内置 zh 文本，usingBuiltinPhrases=true，dirty=false', () => {
    const f = fakeScope({ value: { enabled: true, phrases: [] } })
    const snap = createCardModel(f.scope).getSnapshot()
    expect(snap.phrasesText).toBe(DEFAULT_PHRASES_ZH.join('\n'))
    expect(snap.usingBuiltinPhrases).toBe(true)
    expect(snap.dirty).toBe(false)
  })

  it("locale 'en' → 显示内置 EN 文本", () => {
    const f = fakeScope({ value: { enabled: true, phrases: [] } })
    const snap = createCardModel(f.scope, 'en').getSnapshot()
    expect(snap.phrasesText).toBe(DEFAULT_PHRASES_EN.join('\n'))
    expect(snap.usingBuiltinPhrases).toBe(true)
  })

  it('编辑内置内容 → usingBuiltinPhrases=false；改回空 → true', () => {
    const f = fakeScope({ value: { enabled: true, phrases: [] } })
    const model = createCardModel(f.scope)
    model.setPhrasesText('自定义一条')
    expect(model.getSnapshot().usingBuiltinPhrases).toBe(false)
    model.setPhrasesText('')
    expect(model.getSnapshot().usingBuiltinPhrases).toBe(true)
  })

  it('非空配置 → 行为不变（显示配置 join，usingBuiltinPhrases=false）', () => {
    const f = fakeScope({ value: { enabled: true, phrases: ['摸鱼中', '划水中'] } })
    const snap = createCardModel(f.scope).getSnapshot()
    expect(snap.phrasesText).toBe('摸鱼中\n划水中')
    expect(snap.usingBuiltinPhrases).toBe(false)
    expect(snap.dirty).toBe(false)
  })
})
describe('空配置预填内置短语（Task 2 dirty 与保存归一化）', () => {
  it('未改动直接 save → 不写请求，显示值仍为内置文本', async () => {
    const f = fakeScope({ value: { enabled: true, phrases: [] } })
    const model = createCardModel(f.scope)
    await model.save()
    expect(f.calls).toEqual([])
    expect(f.batches).toEqual([])
    expect(model.getSnapshot().status).toBe('')
    const snap = model.getSnapshot()
    expect(snap.phrasesText).toBe(DEFAULT_PHRASES_ZH.join('\n'))
    expect(snap.usingBuiltinPhrases).toBe(true)
    expect(snap.dirty).toBe(false)
  })

  it('删一条后 save → 写显式列表（少一条）', async () => {
    const f = fakeScope({ value: { enabled: true, phrases: [] } })
    const model = createCardModel(f.scope)
    const edited = DEFAULT_PHRASES_ZH.filter((_, i) => i !== 0)
    model.setPhrasesText(edited.join('\n'))
    await model.save()
    expect(f.calls).toEqual([['phrases', edited]])
    expect(model.getSnapshot().dirty).toBe(false)
  })

  it('加一条后 save → 写显式列表（多一条）', async () => {
    const f = fakeScope({ value: { enabled: true, phrases: [] } })
    const model = createCardModel(f.scope)
    const edited = [...DEFAULT_PHRASES_ZH, '自定义一条']
    model.setPhrasesText(edited.join('\n'))
    await model.save()
    expect(f.calls).toEqual([['phrases', edited]])
  })

  it('自定义配置后清空输入框 save → 写 []（回到内置）', async () => {
    const f = fakeScope({ value: { enabled: true, phrases: ['自定义'] } })
    const model = createCardModel(f.scope)
    model.setPhrasesText('')
    await model.save()
    expect(f.calls).toEqual([['phrases', []]])
    expect(model.getSnapshot().usingBuiltinPhrases).toBe(true)
  })

  it('把内容改回内置 → dirty 回落 false', () => {
    const f = fakeScope({ value: { enabled: true, phrases: [] } })
    const model = createCardModel(f.scope)
    model.setPhrasesText(DEFAULT_PHRASES_ZH.slice(0, -1).join('\n'))
    expect(model.getSnapshot().dirty).toBe(true)
    model.setPhrasesText(DEFAULT_PHRASES_ZH.join('\n'))
    expect(model.getSnapshot().dirty).toBe(false)
  })
})
