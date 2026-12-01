import { describe, expect, it } from 'vitest'
import { buildOptions, diffText, targetOf } from '../src/client/options.js'
import { computeSyncState, diffOf, sameRouteSet } from '../src/state.js'
import type { CatalogSnapshot } from '../src/catalog.js'
import type { SyncState } from '../src/client/config-api.js'

const t = (key: string): string => key

const catalog = (routes: [string, string][]): CatalogSnapshot => {
  const providers: CatalogSnapshot['providers'] = []
  for (const [provider, model] of routes) {
    const found = providers.find((p) => p.provider === provider)
    if (found) found.models.push(model)
    else providers.push({ provider, name: provider, models: [model] })
  }
  return {
    providers,
    routes: routes.map(([provider, model]) => ({ provider, model })),
    ok: providers.length > 0,
  }
}

const state = (over: Partial<SyncState> = {}): SyncState => ({
  sessionId: 's1',
  session: [{ provider: 'magpie', model: 'a' }],
  global: { enabled: true, routes: [{ provider: 'magpie', model: 'a' }] },
  catalog: { providers: [], ok: true },
  sessionNeedsSync: false,
  globalNeedsSync: false,
  globalDiff: { added: 0, removed: 0 },
  sessionDiff: { added: 0, removed: 0 },
  mode: 'add',
  ...over,
})

describe('diffOf / sameRouteSet', () => {
  it('集合比较与顺序无关', () => {
    expect(
      sameRouteSet(
        [
          { provider: 'a', model: 'x' },
          { provider: 'a', model: 'y' },
        ],
        [
          { provider: 'a', model: 'y' },
          { provider: 'a', model: 'x' },
        ],
      ),
    ).toBe(true)
  })
  it('计数新增与移除', () => {
    expect(
      diffOf(
        [{ provider: 'a', model: 'x' }],
        [
          { provider: 'a', model: 'x' },
          { provider: 'a', model: 'z' },
        ],
      ),
    ).toEqual({ added: 1, removed: 0 })
  })
})

describe('computeSyncState', () => {
  it('会话与全局一致 -> sessionNeedsSync=false', () => {
    const s = computeSyncState({
      sessionId: 's1',
      session: [{ provider: 'm', model: 'a' }],
      global: { enabled: true, routes: [{ provider: 'm', model: 'a' }] },
      catalog: catalog([['m', 'a']]),
      mode: 'add',
      globalDiff: { added: 0, removed: 0 },
    })
    expect(s.sessionNeedsSync).toBe(false)
    expect(s.globalNeedsSync).toBe(false)
  })
  it('全局相对目录多出模型 -> globalNeedsSync=true 且计数正确', () => {
    const s = computeSyncState({
      sessionId: 's1',
      session: null,
      global: { enabled: true, routes: [{ provider: 'm', model: 'a' }] },
      catalog: catalog([
        ['m', 'a'],
        ['m', 'b'],
      ]),
      mode: 'add',
      globalDiff: { added: 1, removed: 0 },
    })
    expect(s.globalNeedsSync).toBe(true)
    expect(s.globalDiff).toEqual({ added: 1, removed: 0 })
  })
  it('无策略事件的会话不计入会话差异', () => {
    const s = computeSyncState({
      sessionId: 's1',
      session: null,
      global: { enabled: true, routes: [{ provider: 'm', model: 'a' }] },
      catalog: catalog([['m', 'a']]),
      mode: 'add',
      globalDiff: { added: 0, removed: 0 },
    })
    expect(s.sessionNeedsSync).toBe(false)
    expect(s.sessionDiff).toEqual({ added: 0, removed: 0 })
  })
  it('全局未启用且目录有模型 -> 报全局差异（该同步动作是「启用+对齐」，可执行）', () => {
    const s = computeSyncState({
      sessionId: 's1',
      session: [{ provider: 'm', model: 'z' }],
      global: { enabled: false, routes: [{ provider: 'm', model: 'a' }] },
      catalog: catalog([
        ['m', 'a'],
        ['m', 'b'],
      ]),
      mode: 'add',
      globalDiff: { added: 1, removed: 0 },
    })
    expect(s.sessionNeedsSync).toBe(false)
    expect(s.globalNeedsSync).toBe(true)
  })

  it('全局未启用且目录为空 -> 不报差异（无可启用对象）', () => {
    const s = computeSyncState({
      sessionId: 's1',
      session: null,
      global: { enabled: false, routes: [] },
      catalog: { providers: [], routes: [], ok: false },
      mode: 'add',
      globalDiff: { added: 0, removed: 0 },
    })
    expect(s.globalNeedsSync).toBe(false)
  })

  it('目录读取失败时不报全局差异（避免 Icon 常亮）', () => {
    const s = computeSyncState({
      sessionId: 's1',
      session: null,
      global: { enabled: true, routes: [] },
      catalog: { providers: [], routes: [], ok: false },
      mode: 'add',
      globalDiff: { added: 0, removed: 0 },
    })
    expect(s.globalNeedsSync).toBe(false)
  })
})

describe('diffText', () => {
  it('无差异给「已是最新」', () => {
    expect(diffText({ added: 0, removed: 0 }, t)).toBe('command.diff.none')
  })
  it('有差异给计数', () => {
    expect(diffText({ added: 2, removed: 1 }, t)).toBe('command.diff.pending +2 / −1')
  })
})

describe('buildOptions', () => {
  it('全局未启用 -> 单条「启用并同步」可执行项', () => {
    const opts = buildOptions(state({ global: { enabled: false, routes: [] } }), t)
    expect(opts).toHaveLength(1)
    expect(opts[0]!.id).toBe('both')
    expect(opts[0]!.label).toBe('command.option.enable')
    expect(opts[0]!.active).toBe(true)
  })
  it('有差异 -> 三条动作项且 both 高亮', () => {
    const opts = buildOptions(
      state({ globalNeedsSync: true, globalDiff: { added: 3, removed: 0 } }),
      t,
    )
    expect(opts.map((o) => o.id)).toEqual(['both', 'global', 'session'])
    expect(opts[0]!.active).toBe(true)
    expect(opts[1]!.detail).toContain('+3')
  })
  it('无差异 -> 不设 active', () => {
    const opts = buildOptions(state(), t)
    expect(opts[0]!.active).toBeUndefined()
  })
  it('会话无策略事件 -> 会话项给专门文案', () => {
    const opts = buildOptions(state({ session: null }), t)
    expect(opts[2]!.detail).toBe('command.option.noPolicy')
  })
})

describe('targetOf', () => {
  it('映射三个动作 id', () => {
    expect(targetOf('both')).toBe('both')
    expect(targetOf('global')).toBe('global')
    expect(targetOf('session')).toBe('session')
  })
  it('非动作 id 返回 undefined', () => {
    expect(targetOf('disabled')).toBeUndefined()
    expect(targetOf('unknown')).toBeUndefined()
  })
})
