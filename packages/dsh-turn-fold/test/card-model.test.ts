import { describe, expect, it, vi } from 'vitest'
import {
  createCardModel,
  parseBoundedInt,
  type SettingsScopeLike,
} from '../src/client/card-model.js'

function fakeScope(initial: unknown = {}) {
  const listeners = new Set<() => void>()
  let value = initial
  let status = 'ready'
  return {
    set: vi.fn(async (_field: string, next: unknown) => {
      value = { ...(value as object), ...{ [_field]: next } }
      return value
    }),
    getSnapshot: () => ({ status, value, writable: true }),
    subscribe: (listener: () => void) => {
      listeners.add(listener)
      return () => listeners.delete(listener)
    },
    publish(next: unknown, nextStatus = 'ready') {
      value = next
      status = nextStatus
      for (const listener of listeners) listener()
    },
    read: () => value,
  }
}

describe('parseBoundedInt', () => {
  it('合法整数通过，越界/非数字返回 null', () => {
    expect(parseBoundedInt(' 3 ', 1, 20)).toBe(3)
    expect(parseBoundedInt('0', 1, 20)).toBeNull()
    expect(parseBoundedInt('21', 1, 20)).toBeNull()
    expect(parseBoundedInt('3.5', 1, 20)).toBeNull()
    expect(parseBoundedInt('', 1, 20)).toBeNull()
    expect(parseBoundedInt('abc', 1, 20)).toBeNull()
  })
})

describe('createCardModel', () => {
  it('schema 默认值作为初始状态，未编辑时 dirty=false', () => {
    const scope = fakeScope({})
    const model = createCardModel(scope as unknown as SettingsScopeLike)
    const state = model.getSnapshot()
    expect(state.ready).toBe(true)
    expect(state.enabled).toBe(true)
    expect(state.loadTriggerScreensText).toBe('2')
    expect(state.recycleDelaySecondsText).toBe('90')
    expect(state.dirty).toBe(false)
  })

  it('编辑后 dirty=true，保存写回全部字段', async () => {
    const scope = fakeScope({})
    const model = createCardModel(scope as unknown as SettingsScopeLike)
    model.setAutoLoadOlder(false)
    model.setLoadTriggerScreensText('5')
    expect(model.getSnapshot().dirty).toBe(true)
    await model.save()
    expect(scope.set).toHaveBeenCalledWith('autoLoadOlder', false)
    expect(scope.set).toHaveBeenCalledWith('loadTriggerScreens', 5)
    expect(model.getSnapshot().dirty).toBe(false)
    expect(model.getSnapshot().status).toBe('')
  })

  it('非法数值：标记 invalid 且保存被拒绝（不写任何字段）', async () => {
    const scope = fakeScope({})
    const model = createCardModel(scope as unknown as SettingsScopeLike)
    model.setRecycleDelaySecondsText('0')
    expect(model.getSnapshot().recycleDelaySecondsInvalid).toBe(true)
    await model.save()
    expect(scope.set).not.toHaveBeenCalled()
  })

  it('保存失败 → status=error，暂存值保留', async () => {
    const scope = fakeScope({})
    scope.set.mockRejectedValueOnce(new Error('denied'))
    const model = createCardModel(scope as unknown as SettingsScopeLike)
    model.setEnabled(false)
    await model.save()
    expect(model.getSnapshot().status).toBe('error')
    expect(model.getSnapshot().enabled).toBe(false)
  })

  it('ready 期间的发布不覆盖暂存编辑；unavailable → ready 才重新播种', () => {
    const scope = fakeScope({ enabled: true })
    const model = createCardModel(scope as unknown as SettingsScopeLike)
    model.setEnabled(false)
    // ready 期间的外部发布：不得覆盖暂存
    scope.publish({ enabled: true, autoLoadOlder: false })
    expect(model.getSnapshot().enabled).toBe(false)
    // unavailable → ready：重新播种
    scope.publish(undefined, 'unavailable')
    scope.publish({ enabled: true, recycle: false }, 'ready')
    expect(model.getSnapshot().enabled).toBe(true)
    expect(model.getSnapshot().recycle).toBe(false)
  })
})
