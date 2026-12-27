import { describe, expect, it, vi } from 'vitest'
import { createSettingsModel, type SettingsScopeLike } from '../src/client/settings-model.js'

function fakeScope(initial: {
  status?: string
  value?: unknown
  writable?: boolean
  mutateResult?: boolean
  revision?: number
}): SettingsScopeLike & {
  publish(value: unknown, status?: string): void
  calls: unknown[]
  revisions: (number | undefined)[]
} {
  let snap: { status: string; value: unknown; writable: boolean; revision: number } = {
    status: initial.status ?? 'ready',
    value: initial.value ?? {},
    writable: initial.writable ?? true,
    revision: initial.revision ?? 1,
  }
  const listeners = new Set<() => void>()
  const calls: unknown[] = []
  const revisions: (number | undefined)[] = []
  return {
    calls,
    revisions,
    getSnapshot: () => snap,
    subscribe(listener) {
      listeners.add(listener)
      return () => listeners.delete(listener)
    },
    async mutate(ops, expectedRevision) {
      calls.push(ops)
      revisions.push(expectedRevision)
      return initial.mutateResult ?? true
    },
    publish(value, status) {
      snap = { ...snap, value, ...(status === undefined ? {} : { status }) }
      for (const listener of listeners) listener()
    },
  }
}

describe('createSettingsModel', () => {
  it('ready 时用已提交值初始化', () => {
    const scope = fakeScope({ value: { globalSyncMode: 'full', autoSyncGlobal: true } })
    const model = createSettingsModel(scope)
    const s = model.getSnapshot()
    expect(s.ready).toBe(true)
    expect(s.mode).toBe('full')
    expect(s.autoSyncGlobal).toBe(true)
    expect(s.autoAlignOnLoad).toBe(false)
    expect(s.dirty).toBe(false)
  })

  it('未就绪时 ready=false 且不可写', () => {
    const scope = fakeScope({ status: 'unavailable' })
    const model = createSettingsModel(scope)
    expect(model.getSnapshot().ready).toBe(false)
    expect(model.getSnapshot().writable).toBe(false)
  })

  it('编辑后 dirty，discard 恢复', () => {
    const scope = fakeScope({ value: {} })
    const model = createSettingsModel(scope)
    model.setMode('full')
    expect(model.getSnapshot().dirty).toBe(true)
    model.discard()
    expect(model.getSnapshot().dirty).toBe(false)
    expect(model.getSnapshot().mode).toBe('add')
  })

  it('保存成功：只写改过的字段，一次 mutate，dirty 归零', async () => {
    const scope = fakeScope({ value: {} })
    const model = createSettingsModel(scope)
    model.setMode('full')
    model.setAutoSyncGlobal(true)
    await model.save()
    expect(scope.calls).toHaveLength(1)
    const ops = scope.calls[0] as { path: string[]; value: unknown }[]
    expect(ops.map((o) => o.path[0])).toEqual(['globalSyncMode', 'autoSyncGlobal'])
    expect(ops[0]!.value).toBe('full')
    expect(model.getSnapshot().dirty).toBe(false)
    expect(model.getSnapshot().status).toBe('saved')
  })

  it('改回已提交值后 dirty=false，保存不发请求', async () => {
    const scope = fakeScope({ value: { globalSyncMode: 'add' } })
    const model = createSettingsModel(scope)
    model.setMode('full')
    expect(model.getSnapshot().dirty).toBe(true)
    model.setMode('add')
    expect(model.getSnapshot().dirty).toBe(false)
    await model.save()
    expect(scope.calls).toEqual([])
  })

  it('保存携带首次暂存编辑时的 revision', async () => {
    const scope = fakeScope({ value: {}, revision: 7 })
    const model = createSettingsModel(scope)
    model.setMode('full')
    await model.save()
    expect(scope.revisions).toEqual([7])
  })

  it('保存被拒：status=error 且保留暂存', async () => {
    const scope = fakeScope({ value: {}, mutateResult: false })
    const model = createSettingsModel(scope)
    model.setAutoAlignOnLoad(true)
    await model.save()
    expect(model.getSnapshot().status).toBe('error')
    expect(model.getSnapshot().autoAlignOnLoad).toBe(true)
    expect(model.getSnapshot().dirty).toBe(true)
  })

  it('mutate 抛错按失败处理', async () => {
    const scope = fakeScope({ value: {} })
    scope.mutate = async () => {
      throw new Error('boom')
    }
    const model = createSettingsModel(scope)
    model.setMode('full')
    await model.save()
    expect(model.getSnapshot().status).toBe('error')
  })

  it('保存失败后再次编辑会清除 error', async () => {
    const scope = fakeScope({ value: {}, mutateResult: false })
    const model = createSettingsModel(scope)
    model.setAutoAlignOnLoad(true)
    await model.save()
    expect(model.getSnapshot().status).toBe('error')
    model.setAutoAlignOnLoad(false)
    expect(model.getSnapshot().status).toBe('')
    expect(model.getSnapshot().dirty).toBe(false)
  })

  it('未就绪 -> 就绪：自动 seed', () => {
    const scope = fakeScope({ status: 'unavailable' })
    const model = createSettingsModel(scope)
    expect(model.getSnapshot().ready).toBe(false)
    scope.publish({ globalSyncMode: 'full' }, 'ready')
    const s = model.getSnapshot()
    expect(s.ready).toBe(true)
    expect(s.mode).toBe('full')
  })

  it('有暂存编辑时外部发布只刷新基线，不清空编辑', () => {
    const scope = fakeScope({ value: {} })
    const model = createSettingsModel(scope)
    model.setAutoSyncGlobal(true)
    scope.publish({ autoAlignOnLoad: true })
    const s = model.getSnapshot()
    expect(s.autoSyncGlobal).toBe(true)
    expect(s.dirty).toBe(true)
  })

  it('subscribe 在编辑时被通知', () => {
    const scope = fakeScope({ value: {} })
    const model = createSettingsModel(scope)
    const listener = vi.fn()
    model.subscribe(listener)
    model.setMode('full')
    expect(listener).toHaveBeenCalled()
  })
})
