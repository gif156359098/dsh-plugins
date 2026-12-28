import { describe, expect, it } from 'vitest'
import {
  createWebSearchModel,
  type SettingsPathOp,
  type SettingsScopeLike,
} from '../src/client/form-model.js'
import { defaultBackends } from '../src/shared.js'

interface FakeScope extends SettingsScopeLike {
  calls: SettingsPathOp[][]
  revisions: Array<number | undefined>
  accept: boolean
  setValue(value: unknown, user?: unknown): void
}

function fakeScope(
  initial: unknown,
  options: { writable?: boolean; user?: unknown } = {},
): FakeScope {
  let snapshot = {
    status: 'ready',
    value: initial,
    base: undefined as unknown,
    user: options.user ?? {},
    writable: options.writable ?? true,
    revision: 3,
  }
  const listeners = new Set<() => void>()
  const scope: FakeScope = {
    calls: [],
    revisions: [],
    accept: true,
    getSnapshot: () => snapshot,
    subscribe: (listener) => {
      listeners.add(listener)
      return () => {
        listeners.delete(listener)
      }
    },
    mutate: async (ops, expectedRevision) => {
      scope.calls.push(ops.map((op) => ({ ...op })))
      scope.revisions.push(expectedRevision)
      return scope.accept
    },
    setValue: (value, user) => {
      snapshot = { ...snapshot, value, user: user ?? snapshot.user }
      for (const listener of listeners) listener()
    },
  }
  return scope
}

function baseValue(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    enabled: true,
    backendTimeoutMs: 15000,
    totalTimeoutMs: 45000,
    cooldownMs: 60000,
    backends: defaultBackends(),
    ...overrides,
  }
}

describe('createWebSearchModel', () => {
  it('初始快照展示默认全局值与三个免 Key 后端', () => {
    const scope = fakeScope(baseValue())
    const model = createWebSearchModel(scope)
    const snap = model.getSnapshot()
    expect(snap.ready).toBe(true)
    expect(snap.enabled).toBe(true)
    expect(snap.backendTimeoutText).toBe('15000')
    expect(snap.rows.map((r) => r.id)).toEqual(['exa-keyless', 'tavily-keyless', 'jina-keyless'])
    expect(snap.order).toEqual([
      { source: 'row', index: 0 },
      { source: 'row', index: 1 },
      { source: 'row', index: 2 },
    ])
    expect(snap.dirty).toBe(false)
    expect(snap.invalid).toBe(false)
  })

  it('切换启用后保存只写变化的字段，成功后清空暂存', async () => {
    const scope = fakeScope(baseValue())
    const model = createWebSearchModel(scope)
    model.setEnabled(false)
    expect(model.getSnapshot().dirty).toBe(true)
    await model.save()
    expect(scope.calls).toEqual([[{ op: 'set', path: ['enabled'], value: false }]])
    expect(scope.revisions).toEqual([3])
    expect(model.getSnapshot().status).toBe('saved')
    expect(model.getSnapshot().dirty).toBe(false)
    expect(model.getSnapshot().savedCount).toBe(1)
  })

  it('字段级写入 API Key 与清除 Key，不整数组覆盖（避免丢其它行的 secret）', async () => {
    const scope = fakeScope(baseValue())
    const model = createWebSearchModel(scope)
    model.updateRow(0, { apiKeyDraft: 'exa-secret' })
    model.updateRow(1, { clearKey: true })
    await model.save()
    expect(scope.calls[0]).toEqual([
      { op: 'set', path: ['backends', '0', 'apiKey'], value: 'exa-secret' },
      { op: 'unset', path: ['backends', '1', 'apiKey'] },
    ])
  })

  it('删除行使用降序 unset，新增行追加在剩余长度之后', async () => {
    const scope = fakeScope(baseValue())
    const model = createWebSearchModel(scope)
    model.removeRow(0)
    model.removeRow(2)
    model.addRow('brave')
    const added = model.getSnapshot().added
    expect(added).toHaveLength(1)
    expect(added[0].kind).toBe('brave')
    expect(added[0].priorityText).toBe('30')
    model.updateAdded(added[0].key, { apiKeyDraft: 'brave-secret' })
    await model.save()
    const ops = scope.calls[0]
    expect(ops.slice(0, 2)).toEqual([
      { op: 'unset', path: ['backends', '2'] },
      { op: 'unset', path: ['backends', '0'] },
    ])
    expect(ops[2]).toMatchObject({
      op: 'set',
      path: ['backends', '1'],
      value: { kind: 'brave', apiKey: 'brave-secret', priority: 30, search: true, fetch: false },
    })
  })

  it('拖拽重排统一改写优先级并生成字段级 priority 写入', async () => {
    const scope = fakeScope(baseValue())
    const model = createWebSearchModel(scope)
    model.reorder(0, 2)
    const snap = model.getSnapshot()
    expect(snap.order).toEqual([
      { source: 'row', index: 1 },
      { source: 'row', index: 2 },
      { source: 'row', index: 0 },
    ])
    expect(snap.rows.map((r) => r.priorityText)).toEqual(['30', '10', '20'])
    expect(snap.dirty).toBe(true)
    await model.save()
    expect(scope.calls[0]).toEqual([
      { op: 'set', path: ['backends', '0', 'priority'], value: 30 },
      { op: 'set', path: ['backends', '1', 'priority'], value: 10 },
      { op: 'set', path: ['backends', '2', 'priority'], value: 20 },
    ])
  })

  it('新增行与已有行一起参与拖拽排序，discard 可恢复原顺序', () => {
    const scope = fakeScope(baseValue())
    const model = createWebSearchModel(scope)
    const key = model.addRow('brave')
    expect(key).toBe('brave-1')
    model.reorder(3, 0)
    const snap = model.getSnapshot()
    expect(snap.order).toEqual([
      { source: 'added', key },
      { source: 'row', index: 0 },
      { source: 'row', index: 1 },
      { source: 'row', index: 2 },
    ])
    expect(snap.added[0].priorityText).toBe('10')
    expect(snap.rows.map((r) => r.priorityText)).toEqual(['20', '30', '40'])
    model.discard()
    const reset = model.getSnapshot()
    expect(reset.order).toEqual([
      { source: 'row', index: 0 },
      { source: 'row', index: 1 },
      { source: 'row', index: 2 },
    ])
    expect(reset.dirty).toBe(false)
  })

  it('校验失败时标记 invalid 且不调用 mutate', async () => {
    const scope = fakeScope(baseValue())
    const model = createWebSearchModel(scope)
    model.updateRow(0, { quotaLimitText: '-1' })
    expect(model.getSnapshot().rows[0].invalid.quotaLimit).toBe(true)
    expect(model.getSnapshot().invalid).toBe(true)
    await model.save()
    expect(scope.calls).toHaveLength(0)
    model.updateRow(0, { quotaLimitText: '0', searchCostText: 'abc' })
    expect(model.getSnapshot().rows[0].invalid.searchCost).toBe(true)
    await model.save()
    expect(scope.calls).toHaveLength(0)
  })

  it('全局数值越界时 invalid 且不保存；恢复默认生成 unset', async () => {
    const scope = fakeScope(baseValue(), { user: { cooldownMs: 30000 } })
    const model = createWebSearchModel(scope)
    model.setGlobalNumber('cooldownMs', '10')
    expect(model.getSnapshot().cooldownInvalid).toBe(true)
    await model.save()
    expect(scope.calls).toHaveLength(0)
    model.resetGlobalNumber('cooldownMs')
    expect(model.getSnapshot().cooldownInvalid).toBe(false)
    expect(model.getSnapshot().cooldownOverridden).toBe(true)
    await model.save()
    expect(scope.calls[0]).toEqual([{ op: 'unset', path: ['cooldownMs'] }])
  })

  it('宿主拒绝写入时置 error 并保留草稿；discard 清空暂存', async () => {
    const scope = fakeScope(baseValue())
    scope.accept = false
    const model = createWebSearchModel(scope)
    model.updateRow(0, { label: 'My Exa' })
    await model.save()
    expect(model.getSnapshot().status).toBe('error')
    expect(model.getSnapshot().rows[0].label).toBe('My Exa')
    expect(model.getSnapshot().dirty).toBe(true)
    model.discard()
    expect(model.getSnapshot().rows[0].label).toBe('Exa MCP (keyless)')
    expect(model.getSnapshot().dirty).toBe(false)
    expect(model.getSnapshot().status).toBe('')
  })

  it('scope 更新后快照随之刷新', () => {
    const scope = fakeScope(baseValue())
    const model = createWebSearchModel(scope)
    const seen: boolean[] = []
    const off = model.subscribe(() => seen.push(model.getSnapshot().enabled))
    scope.setValue(baseValue({ enabled: false }))
    expect(seen).toEqual([false])
    expect(model.getSnapshot().enabled).toBe(false)
    off()
  })
})
