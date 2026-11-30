/* eslint-disable @typescript-eslint/no-explicit-any */
import { describe, expect, it, vi } from 'vitest'
import { applyGlobalSync, mergeCatalog, namespaceRevision } from '../src/global-sync.js'
import type { CatalogSnapshot } from '../src/catalog.js'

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

const empty: CatalogSnapshot = { providers: [], routes: [], ok: false }

describe('mergeCatalog', () => {
  it('add: 保留手工排除项并追加新模型', () => {
    const existing = [
      { provider: 'magpie', model: 'a' },
      { provider: 'magpie', model: 'b' },
    ]
    const result = mergeCatalog(
      existing,
      catalog([
        ['magpie', 'a'],
        ['magpie', 'c'],
      ]),
      'add',
    )
    expect(result.routes).toEqual([
      { provider: 'magpie', model: 'a' },
      { provider: 'magpie', model: 'b' },
      { provider: 'magpie', model: 'c' },
    ])
    expect(result.added).toBe(1)
    expect(result.removed).toBe(0)
  })

  it('add: 剔除 provider 已消失的 route', () => {
    const existing = [
      { provider: 'gone', model: 'x' },
      { provider: 'magpie', model: 'a' },
    ]
    const result = mergeCatalog(existing, catalog([['magpie', 'a']]), 'add')
    expect(result.routes).toEqual([{ provider: 'magpie', model: 'a' }])
    expect(result.removed).toBe(1)
  })

  it('full: 直接等于目录（手工排除项被加回）', () => {
    const existing = [{ provider: 'magpie', model: 'a' }]
    const result = mergeCatalog(
      existing,
      catalog([
        ['magpie', 'a'],
        ['magpie', 'b'],
      ]),
      'full',
    )
    expect(result.routes).toEqual([
      { provider: 'magpie', model: 'a' },
      { provider: 'magpie', model: 'b' },
    ])
    expect(result.added).toBe(1)
    expect(result.removed).toBe(0)
  })

  it('空目录 -> 空结果', () => {
    const result = mergeCatalog([{ provider: 'magpie', model: 'a' }], empty, 'add')
    expect(result.routes).toEqual([])
  })
})

describe('namespaceRevision', () => {
  it('取出目标 namespace 的 revision', () => {
    const value = {
      writable: true,
      namespaces: [
        { ns: 'x', revision: 3 },
        { ns: 'y', revision: 7 },
      ],
    }
    expect(namespaceRevision(value, 'y')).toBe(7)
  })
  it('缺失时返回 undefined', () => {
    expect(namespaceRevision({ namespaces: [] }, 'y')).toBeUndefined()
    expect(namespaceRevision(undefined, 'y')).toBeUndefined()
  })
})

describe('applyGlobalSync', () => {
  const merged = { routes: [{ provider: 'magpie', model: 'a' }], added: 1, removed: 0 }

  it('无差异 -> unchanged，不写', async () => {
    const mutate = vi.fn()
    const outcome = await applyGlobalSync({
      settings: { describe: () => ({ namespaces: [{ ns: 'n', revision: 1 }] }), mutate },
      namespace: 'n',
      merged: { routes: [{ provider: 'magpie', model: 'a' }], added: 0, removed: 0 },
      mode: 'add',
      current: [],
    })
    expect(outcome.status).toBe('unchanged')
    expect(mutate).not.toHaveBeenCalled()
  })

  it('settings 缺失 -> failed', async () => {
    const outcome = await applyGlobalSync({
      settings: undefined,
      namespace: 'n',
      merged,
      mode: 'add',
      current: [],
    })
    expect(outcome).toMatchObject({ status: 'failed', reason: 'no-settings' })
  })

  it('namespace 不存在 -> failed', async () => {
    const outcome = await applyGlobalSync({
      settings: { describe: () => ({ namespaces: [] }), mutate: vi.fn() },
      namespace: 'n',
      merged,
      mode: 'add',
      current: [],
    })
    expect(outcome).toMatchObject({ status: 'failed', reason: 'namespace-missing' })
  })

  it('写入成功 -> 带 revision 的 mutate', async () => {
    const mutate = vi.fn(async () => undefined)
    const outcome = await applyGlobalSync({
      settings: { describe: () => ({ namespaces: [{ ns: 'n', revision: 5 }] }), mutate },
      namespace: 'n',
      merged,
      mode: 'add',
      current: [],
    })
    expect(outcome).toMatchObject({ status: 'updated', added: 1, removed: 0, total: 1 })
    expect(mutate).toHaveBeenCalledOnce()
    const [, ops, revision] = mutate.mock.calls[0] as unknown as [string, any[], number]
    expect(revision).toBe(5)
    expect(ops[0]).toMatchObject({ op: 'set', path: ['allowedModels'] })
  })

  it('写入被拒 -> failed reason write-refused', async () => {
    const outcome = await applyGlobalSync({
      settings: {
        describe: () => ({ namespaces: [{ ns: 'n', revision: 1 }] }),
        mutate: async () => {
          throw new Error('conflict')
        },
      },
      namespace: 'n',
      merged,
      mode: 'add',
      current: [],
    })
    expect(outcome).toMatchObject({ status: 'failed', reason: 'write-refused' })
  })
})
