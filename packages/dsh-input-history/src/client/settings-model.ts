/**
 * 设置卡片逻辑（纯 TypeScript，无 React/cordis 依赖，可直接单测）：
 * 单一字段 maxEntries（16..1024 整数，默认 256）的 staged 表单。
 */

/** host Config 默认值（保持同步）。 */
export const DEFAULT_MAX_ENTRIES = 256
export const MIN_MAX_ENTRIES = 16
export const MAX_MAX_ENTRIES = 1024

/** 校验并解析容量输入：空或非 16–1024 整数 → null（invalid）。 */
export function parseMaxEntries(text: string): number | null {
  const trimmed = text.trim()
  if (trimmed === '') return null
  if (!/^\d+$/.test(trimmed)) return null
  const n = Number(trimmed)
  if (!Number.isInteger(n) || n < MIN_MAX_ENTRIES || n > MAX_MAX_ENTRIES) return null
  return n
}

/** SettingsScope 的最小运行时形状（测试可 mock，避免 cordis 依赖）。 */
export interface SettingsScopeLike {
  getSnapshot(): { status: string; value?: unknown; writable: boolean }
  subscribe(listener: () => void): () => void
  set(field: string, value: unknown): Promise<unknown>
}

export type SettingsStatus = '' | 'saving' | 'saved' | 'error'

export interface SettingsModelSnapshot {
  ready: boolean
  writable: boolean
  maxEntriesText: string
  invalid: boolean
  overridden: boolean
  dirty: boolean
  status: SettingsStatus
}

export interface SettingsModel {
  getSnapshot(): SettingsModelSnapshot
  subscribe(listener: () => void): () => void
  setMaxEntriesText(value: string): void
  save(): Promise<void>
  reset(): void
  discard(): void
  /** 释放 scope 订阅。 */
  dispose(): void
}

interface Baseline {
  maxEntries: number
  overridden: boolean
}

/**
 * 单字段 staged 表单：编辑留在本地，保存时 scope.set 写入；
 * 拒绝写入保留 staged 值并报 error；seed 仅在 loading/unavailable→ready
 * 转换时发生（绝不覆盖已 staged 编辑）；dirty 对比 committed baseline。
 */
export function createSettingsModel(scope: SettingsScopeLike): SettingsModel {
  let ready = false
  let writable = false
  let baseline: Baseline = { maxEntries: DEFAULT_MAX_ENTRIES, overridden: false }
  let text = String(DEFAULT_MAX_ENTRIES)
  let status: SettingsStatus = ''
  const listeners = new Set<() => void>()
  // useSyncExternalStore 硬约束：无实际变化时 getSnapshot 必须返回同一引用
  // （否则 React 在后续渲染中判定"快照已变"，触发 #185 无限循环）。
  let cachedSnapshot: SettingsModelSnapshot | undefined = undefined

  const notify = () => {
    for (const fn of listeners) fn()
  }

  const adopt = () => {
    const snap = scope.getSnapshot()
    ready = snap.status === 'ready'
    writable = snap.writable
    const value = snap.value as { maxEntries?: unknown; user?: unknown } | undefined
    if (ready && value !== undefined) {
      const n = value.maxEntries ?? DEFAULT_MAX_ENTRIES
      const parsed = typeof n === 'number' ? n : DEFAULT_MAX_ENTRIES
      baseline = { maxEntries: parsed, overridden: value.user !== undefined }
      if (status === '') text = String(parsed) // 只在非交互状态 seed（编辑中不覆盖）
    } else if (ready) {
      baseline = { maxEntries: DEFAULT_MAX_ENTRIES, overridden: false }
      if (status === '') text = String(DEFAULT_MAX_ENTRIES)
    }
  }

  adopt()
  // 订阅：外部发布后更新 baseline（已 staged 的编辑保留）
  const off = scope.subscribe(() => {
    adopt()
    notify()
  })

  const dirtyOf = (): boolean => {
    const parsed = parseMaxEntries(text)
    return parsed !== null && parsed !== baseline.maxEntries
  }

  const snapshotOf = (): SettingsModelSnapshot => {
    const next: SettingsModelSnapshot = {
      ready,
      writable,
      maxEntriesText: text,
      invalid: parseMaxEntries(text) === null,
      overridden: baseline.overridden,
      dirty: dirtyOf(),
      status,
    }
    const prev = cachedSnapshot
    if (
      prev !== undefined &&
      prev.ready === next.ready &&
      prev.writable === next.writable &&
      prev.maxEntriesText === next.maxEntriesText &&
      prev.invalid === next.invalid &&
      prev.overridden === next.overridden &&
      prev.dirty === next.dirty &&
      prev.status === next.status
    ) {
      return prev
    }
    cachedSnapshot = next
    return next
  }

  return {
    getSnapshot: snapshotOf,
    subscribe: (fn) => {
      listeners.add(fn)
      return () => {
        listeners.delete(fn)
      }
    },
    setMaxEntriesText: (value) => {
      text = value
      status = ''
      notify()
    },
    save: async () => {
      const parsed = parseMaxEntries(text)
      if (parsed === null) return
      status = 'saving'
      notify()
      try {
        await scope.set('maxEntries', parsed)
        baseline = { maxEntries: parsed, overridden: true }
        status = ''
        notify()
      } catch {
        status = 'error'
        notify()
      }
    },
    reset: () => {
      text = String(DEFAULT_MAX_ENTRIES)
      status = ''
      notify()
    },
    discard: () => {
      text = String(baseline.maxEntries)
      status = ''
      notify()
    },
    dispose: off,
  }
}
