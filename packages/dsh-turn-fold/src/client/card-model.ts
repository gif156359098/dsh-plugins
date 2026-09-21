import { DEFAULT_SETTINGS, parseFoldSettings, type FoldSettings } from './settings.js'

export type CardStatus = '' | 'saving' | 'error'

/** SettingsScope 的结构子集：便于单测（不需要 cordis）。 */
export interface SettingsScopeLike {
  getSnapshot(): { status: string; value?: unknown; writable: boolean }
  subscribe(listener: () => void): () => void
  set(field: string, value: unknown): Promise<unknown>
}

export interface CardSnapshot {
  ready: boolean
  writable: boolean
  status: CardStatus
  enabled: boolean
  autoLoadOlder: boolean
  loadTriggerScreensText: string
  loadTriggerScreensInvalid: boolean
  recycle: boolean
  anchorGuard: boolean
  recycleDelaySecondsText: string
  recycleDelaySecondsInvalid: boolean
  /** 暂存值与已提交设置是否不同。 */
  dirty: boolean
}

export interface CardModel {
  getSnapshot(): CardSnapshot
  subscribe(listener: () => void): () => void
  setEnabled(value: boolean): void
  setAutoLoadOlder(value: boolean): void
  setLoadTriggerScreensText(value: string): void
  setRecycle(value: boolean): void
  setAnchorGuard(value: boolean): void
  setRecycleDelaySecondsText(value: string): void
  save(): Promise<void>
}

/** 解析有界整数输入：非数字/越界 → null（invalid）。 */
export function parseBoundedInt(text: string, min: number, max: number): number | null {
  const trimmed = text.trim()
  if (!/^\d+$/.test(trimmed)) return null
  const value = Number(trimmed)
  if (!Number.isSafeInteger(value) || value < min || value > max) return null
  return value
}

/** 官方 schema 的边界（与 host Config 保持一致）。 */
export const TRIGGER_MIN = 1
export const TRIGGER_MAX = 20
export const DELAY_MIN = 10
export const DELAY_MAX = 3600

/**
 * 配置表单模型：暂存编辑直到保存；命名空间未就绪时以 schema 默认值呈现且不可写
 * （官方 PluginConfigForm 契约：只有保存才写入，离开页面即丢弃暂存编辑，
 * 因此没有「放弃修改」控件，模型随组件挂载/卸载生灭）。
 */
export function createCardModel(scope: SettingsScopeLike): CardModel {
  const listeners = new Set<() => void>()
  let snapshot: CardSnapshot

  const baseline = (): FoldSettings => {
    const state = scope.getSnapshot()
    return state.status === 'ready' ? parseFoldSettings(state.value) : DEFAULT_SETTINGS
  }

  const toSnapshot = (): CardSnapshot => {
    const state = scope.getSnapshot()
    const committed = baseline()
    const trigger = parseBoundedInt(triggerText, TRIGGER_MIN, TRIGGER_MAX)
    const delay = parseBoundedInt(delayText, DELAY_MIN, DELAY_MAX)
    const committedTrigger = String(committed.loadTriggerScreens)
    const committedDelay = String(committed.recycleDelaySeconds)
    return {
      ready: state.status === 'ready',
      writable: state.status === 'ready' && state.writable !== false,
      status,
      enabled,
      autoLoadOlder,
      loadTriggerScreensText: triggerText,
      loadTriggerScreensInvalid: trigger === null,
      recycle,
      anchorGuard,
      recycleDelaySecondsText: delayText,
      recycleDelaySecondsInvalid: delay === null,
      dirty:
        enabled !== committed.enabled ||
        autoLoadOlder !== committed.autoLoadOlder ||
        recycle !== committed.recycle ||
        anchorGuard !== committed.anchorGuard ||
        triggerText !== committedTrigger ||
        delayText !== committedDelay,
    }
  }

  const publish = (): void => {
    snapshot = toSnapshot()
    for (const listener of listeners) listener()
  }

  let status: CardStatus = ''
  let enabled: boolean
  let autoLoadOlder: boolean
  let recycle: boolean
  let anchorGuard: boolean
  let triggerText: string
  let delayText: string

  const seed = (): void => {
    const committed = baseline()
    enabled = committed.enabled
    autoLoadOlder = committed.autoLoadOlder
    recycle = committed.recycle
    anchorGuard = committed.anchorGuard
    triggerText = String(committed.loadTriggerScreens)
    delayText = String(committed.recycleDelaySeconds)
  }

  seed()
  snapshot = toSnapshot()

  let previousStatus = scope.getSnapshot().status
  const unsubscribeScope = scope.subscribe(() => {
    const current = scope.getSnapshot().status
    // 仅在 loading/unavailable → ready 的真实跃迁上重新播种，
    // 否则 ready 期间的发布（例如其它页面保存）会覆盖用户暂存编辑。
    if (current === 'ready' && previousStatus !== 'ready') seed()
    previousStatus = current
    publish()
  })
  // 订阅由组件生命周期持有；这里不做自动清理，dispose 由 GC 随模型一起结束。
  void unsubscribeScope

  return {
    getSnapshot: () => snapshot,
    subscribe(listener) {
      listeners.add(listener)
      return () => listeners.delete(listener)
    },
    setEnabled(value) {
      enabled = value
      publish()
    },
    setAutoLoadOlder(value) {
      autoLoadOlder = value
      publish()
    },
    setLoadTriggerScreensText(value) {
      triggerText = value
      publish()
    },
    setRecycle(value) {
      recycle = value
      publish()
    },
    setAnchorGuard(value) {
      anchorGuard = value
      publish()
    },
    setRecycleDelaySecondsText(value) {
      delayText = value
      publish()
    },
    async save() {
      const trigger = parseBoundedInt(triggerText, TRIGGER_MIN, TRIGGER_MAX)
      const delay = parseBoundedInt(delayText, DELAY_MIN, DELAY_MAX)
      if (trigger === null || delay === null) return
      status = 'saving'
      publish()
      try {
        await scope.set('enabled', enabled)
        await scope.set('autoLoadOlder', autoLoadOlder)
        await scope.set('loadTriggerScreens', trigger)
        await scope.set('recycle', recycle)
        await scope.set('anchorGuard', anchorGuard)
        await scope.set('recycleDelaySeconds', delay)
        status = ''
      } catch {
        status = 'error'
      }
      publish()
    },
  }
}
