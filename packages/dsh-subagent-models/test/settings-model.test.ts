import { describe, expect, it, vi } from 'vitest'
import { createSettingsModel, type SettingsScopeLike } from '../src/client/settings-model.js'

function fakeScope(initial: {
  status?: string
  value?: unknown
  writable?: boolean
  mutateResult?: boolean
}): SettingsScopeLike & { publish(value: unknown, status?: string): void; calls: unknown[] } {
  let snap: { status: string; value: unknown; writable: boolean } = {
    status: initial.status ?? 'ready',
    value: initial.value ?? {},
    writable: initial.writable ?? true,
  }
  const listeners = new Set<() => void>()
  const calls: unknown[] = []
  return {
    calls,
    getSnapshot: () => snap,
    subscribe(listener) {
      listeners.add(listener)
      return () => listeners.delete(listener)
    },
    async mutate(ops) {
      calls.push(ops)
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

  it('保存成功：一次 mutate 三个字段，dirty 归零', async () => {
    const scope = fakeScope({ value: {} })
    const model = createSettingsModel(scope)
    model.setMode('full')
    model.setAutoSyncGlobal(true)
    await model.save()
    expect(scope.calls).toHaveLength(1)
    const ops = scope.calls[0] as { path: string[]; value: unknown }[]
    expect(ops.map((o) => o.path[0])).toEqual([
      'globalSyncMode',
      'autoSyncGlobal',
      'autoAlignOnLoad',
    ])
    expect(ops[0]!.value).toBe('full')
    expect(model.getSnapshot().dirty).toBe(false)
    expect(model.getSnapshot().status).toBe('saved')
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
