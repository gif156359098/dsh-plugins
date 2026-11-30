/**
 * 插件设置表单的暂存模型（纯逻辑，便于单测，不依赖 cordis / React）。
 *
 * 三个字段：
 * - globalSyncMode：全局同步模式（add = 增补 / full = 全量覆盖）
 * - autoSyncGlobal：模型目录变化时自动更新全局列表（默认关）
 * - autoAlignOnLoad：会话打开时对齐已有策略的旧会话（默认关）
 *
 * 契约与官方 PluginConfigForm 一致：编辑只进暂存，点保存才一次 mutate 写入；
 * 离开页面即丢弃。dirty 用「暂存 vs 已提交基线」比较，基线在 seed / 外部发布 /
 * 保存成功后刷新。
 */
import type { GlobalSyncMode } from '../global-sync.js'

/** 设置值的 JSON 形状（对齐官方 ConfigForm.mutate 的 JsonValue）。 */
export type SettingsJsonValue =
  string | number | boolean | null | SettingsJsonValue[] | { [key: string]: SettingsJsonValue }

/** 官方 ConfigForm 的结构子集（去 cordis 化，便于测试替身）。 */
export interface SettingsScopeLike {
  getSnapshot(): { status: string; value?: unknown; writable: boolean }
  subscribe(listener: () => void): () => void
  mutate(ops: readonly { op: 'set'; path: string[]; value: SettingsJsonValue }[]): Promise<boolean>
}

export type SaveStatus = '' | 'saving' | 'saved' | 'error'

export interface SettingsSnapshot {
  ready: boolean
  writable: boolean
  mode: GlobalSyncMode
  autoSyncGlobal: boolean
  autoAlignOnLoad: boolean
  dirty: boolean
  status: SaveStatus
}

export interface SettingsModel {
  getSnapshot(): SettingsSnapshot
  subscribe(listener: () => void): () => void
  setMode(mode: GlobalSyncMode): void
  setAutoSyncGlobal(value: boolean): void
  setAutoAlignOnLoad(value: boolean): void
  save(): Promise<void>
  /** 丢弃暂存编辑，重新读取已提交设置。 */
  discard(): void
}

interface Baseline {
  mode: GlobalSyncMode
  autoSyncGlobal: boolean
  autoAlignOnLoad: boolean
}

function readBaseline(value: unknown): Baseline {
  const v = (value ?? {}) as {
    globalSyncMode?: unknown
    autoSyncGlobal?: unknown
    autoAlignOnLoad?: unknown
  }
  return {
    mode: v.globalSyncMode === 'full' ? 'full' : 'add',
    autoSyncGlobal: v.autoSyncGlobal === true,
    autoAlignOnLoad: v.autoAlignOnLoad === true,
  }
}

function same(a: Baseline, b: Baseline): boolean {
  return (
    a.mode === b.mode &&
    a.autoSyncGlobal === b.autoSyncGlobal &&
    a.autoAlignOnLoad === b.autoAlignOnLoad
  )
}

/**
 * 创建暂存模型。
 * @param scope - 官方 configForms 表单（结构子集）。
 * @returns 只读快照 + 编辑与保存动作。
 */
export function createSettingsModel(scope: SettingsScopeLike): SettingsModel {
  const listeners = new Set<() => void>()
  let baseline: Baseline = readBaseline(undefined)
  let staged: Baseline = { ...baseline }
  let seeded = false
  let previousStatus = scope.getSnapshot().status
  let status: SaveStatus = ''

  const snapshot = (): SettingsSnapshot => {
    const s = scope.getSnapshot()
    const ready = s.status === 'ready'
    return {
      ready,
      writable: ready && s.writable !== false,
      mode: staged.mode,
      autoSyncGlobal: staged.autoSyncGlobal,
      autoAlignOnLoad: staged.autoAlignOnLoad,
      dirty: !same(staged, baseline),
      status,
    }
  }

  let current = snapshot()
  const publish = (): void => {
    current = snapshot()
    for (const listener of listeners) listener()
  }

  const seed = (): void => {
    baseline = readBaseline(scope.getSnapshot().value)
    staged = { ...baseline }
    seeded = true
    status = ''
  }

  const onScopeChange = (): void => {
    const s = scope.getSnapshot()
    const ready = s.status === 'ready'
    // 只在「进入 ready」那一次 seed：之后的外部发布会覆盖暂存编辑。
    if (ready && (!seeded || previousStatus !== 'ready')) {
      seed()
    } else if (ready && !same(staged, baseline)) {
      // 已 seed 且用户有未保存编辑：只刷新基线，保留暂存。
      baseline = readBaseline(s.value)
    } else if (ready) {
      seed()
    }
    previousStatus = s.status
    publish()
  }

  scope.subscribe(onScopeChange)
  if (scope.getSnapshot().status === 'ready') seed()
  current = snapshot()

  return {
    getSnapshot: () => current,
    subscribe(listener) {
      listeners.add(listener)
      return () => listeners.delete(listener)
    },
    setMode(mode) {
      staged = { ...staged, mode }
      publish()
    },
    setAutoSyncGlobal(value) {
      staged = { ...staged, autoSyncGlobal: value }
      publish()
    },
    setAutoAlignOnLoad(value) {
      staged = { ...staged, autoAlignOnLoad: value }
      publish()
    },
    async save() {
      status = 'saving'
      publish()
      let ok = false
      try {
        ok = await scope.mutate([
          { op: 'set', path: ['globalSyncMode'], value: staged.mode },
          { op: 'set', path: ['autoSyncGlobal'], value: staged.autoSyncGlobal },
          { op: 'set', path: ['autoAlignOnLoad'], value: staged.autoAlignOnLoad },
        ])
      } catch {
        ok = false
      }
      if (ok) {
        baseline = { ...staged }
        status = 'saved'
      } else {
        status = 'error'
      }
      publish()
    },
    discard() {
      staged = { ...baseline }
      status = ''
      publish()
    },
  }
}
