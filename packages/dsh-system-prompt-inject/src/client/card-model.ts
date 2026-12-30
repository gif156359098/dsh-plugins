import {
  normalizeConfig,
  parseModelList,
  type InjectConfig,
  type InjectPosition,
  type ScopeMode,
} from '../shared.js'

/** 表单状态：空 = 未操作，saved/error 为最近一次保存结果。 */
export type CardStatus = '' | 'saving' | 'saved' | 'error'

/** 表单渲染快照。 */
export interface CardModelSnapshot {
  /** 设置命名空间已就绪。 */
  ready: boolean
  /** 当前可写。 */
  writable: boolean
  /** 总开关。 */
  enabled: boolean
  /** 系统提示词文本。 */
  text: string
  /** 注入位置。 */
  position: InjectPosition
  /** 生效范围模式。 */
  scopeMode: ScopeMode
  /** 选中的预设 id 列表。 */
  presets: string[]
  /** 模型过滤文本（每行一个前缀）。 */
  modelsText: string
  /** 存在未保存的有效改动。 */
  dirty: boolean
  /** 最近一次保存状态。 */
  status: CardStatus
}

/** 配置表单模型接口。 */
export interface CardModel {
  getSnapshot(): CardModelSnapshot
  subscribe(listener: () => void): () => void
  setEnabled(value: boolean): void
  setText(value: string): void
  setPosition(value: InjectPosition): void
  setScopeMode(value: ScopeMode): void
  togglePreset(id: string): void
  setModelsText(value: string): void
  save(): Promise<void>
  discard(): void
}

/** 设置值的 JSON 形状（对齐官方 ConfigForm.mutate 的 JsonValue）。 */
export type SettingsJsonValue =
  string | number | boolean | null | SettingsJsonValue[] | { [key: string]: SettingsJsonValue }

/** 单次 atomic mutate 里的一条路径操作。 */
export type SettingsPathOp =
  { op: 'set'; path: string[]; value: SettingsJsonValue } | { op: 'unset'; path: string[] }

/** 官方 ConfigForm 中本模型用到的结构子集（测试无需 cordis）。 */
export interface SettingsScopeLike {
  getSnapshot(): {
    status: string
    value?: unknown
    user?: unknown
    base?: unknown
    writable: boolean
    revision?: number
  }
  subscribe(listener: () => void): () => void
  mutate(ops: readonly SettingsPathOp[], expectedRevision?: number): Promise<boolean>
}

interface Draft {
  enabled: boolean
  text: string
  position: InjectPosition
  scopeMode: ScopeMode
  presets: string[]
  modelsText: string
}

function committedFrom(value: unknown): InjectConfig {
  if (value === null || typeof value !== 'object') return normalizeConfig(undefined)
  return normalizeConfig(value as Record<string, unknown>)
}

function baseDraft(config: InjectConfig): Draft {
  return {
    enabled: config.enabled,
    text: config.text,
    position: config.position,
    scopeMode: config.scopeMode,
    presets: [...config.presets],
    modelsText: config.models.join('\n'),
  }
}

function sameList(a: readonly string[], b: readonly string[]): boolean {
  return a.length === b.length && a.every((item, index) => item === b[index])
}

/**
 * 按字段暂存的表单模型：未编辑字段跟随外部设置值，编辑过的字段保留草稿；
 * 保存时只把实际变化的字段组成一次 revision 栅栏内的原子写入。
 * @param scope - 官方 ConfigForm 实例
 * @returns 表单模型
 */
export function createCardModel(scope: SettingsScopeLike): CardModel {
  const listeners = new Set<() => void>()
  let staged: Partial<Draft> = {}
  let status: CardStatus = ''
  let saving = false
  let scopeOff: (() => void) | undefined
  let snapshot: CardModelSnapshot

  const draftOf = (config: InjectConfig): Draft => ({ ...baseDraft(config), ...staged })

  const planOf = (config: InjectConfig, draft: Draft): SettingsPathOp[] => {
    const ops: SettingsPathOp[] = []
    if (draft.enabled !== config.enabled) {
      ops.push({ op: 'set', path: ['enabled'], value: draft.enabled })
    }
    if (draft.text !== config.text) ops.push({ op: 'set', path: ['text'], value: draft.text })
    if (draft.position !== config.position) {
      ops.push({ op: 'set', path: ['position'], value: draft.position })
    }
    if (draft.scopeMode !== config.scopeMode) {
      ops.push({ op: 'set', path: ['scopeMode'], value: draft.scopeMode })
    }
    if (!sameList(draft.presets, config.presets)) {
      ops.push({ op: 'set', path: ['presets'], value: [...draft.presets] })
    }
    const models = parseModelList(draft.modelsText)
    if (!sameList(models, config.models)) {
      ops.push({ op: 'set', path: ['models'], value: models })
    }
    return ops
  }

  const compute = (): CardModelSnapshot => {
    const s = scope.getSnapshot()
    const config = committedFrom(s.value)
    const draft = draftOf(config)
    return {
      ready: s.status === 'ready',
      writable: s.writable === true,
      enabled: draft.enabled,
      text: draft.text,
      position: draft.position,
      scopeMode: draft.scopeMode,
      presets: draft.presets,
      modelsText: draft.modelsText,
      dirty: planOf(config, draft).length > 0,
      status,
    }
  }

  const emit = (): void => {
    snapshot = compute()
    for (const listener of listeners) listener()
  }

  const edit = (patch: Partial<Draft>): void => {
    if (saving) return
    staged = { ...staged, ...patch }
    if (status === 'saved' || status === 'error') status = ''
    emit()
  }

  snapshot = compute()

  const model: CardModel = {
    getSnapshot: () => snapshot,
    subscribe: (listener) => {
      listeners.add(listener)
      if (scopeOff === undefined) {
        scopeOff = scope.subscribe(() => emit())
      }
      return () => {
        listeners.delete(listener)
        if (listeners.size === 0 && scopeOff !== undefined) {
          scopeOff()
          scopeOff = undefined
        }
      }
    },
    setEnabled: (value) => edit({ enabled: value }),
    setText: (value) => edit({ text: value }),
    setPosition: (value) => edit({ position: value }),
    setScopeMode: (value) => edit({ scopeMode: value }),
    togglePreset: (id) => {
      const current = draftOf(committedFrom(scope.getSnapshot().value)).presets
      const next = current.includes(id) ? current.filter((item) => item !== id) : [...current, id]
      edit({ presets: next })
    },
    setModelsText: (value) => edit({ modelsText: value }),
    save: async () => {
      const s = scope.getSnapshot()
      if (s.status !== 'ready' || s.writable !== true || saving) return
      const config = committedFrom(s.value)
      const ops = planOf(config, draftOf(config))
      if (ops.length === 0) return
      saving = true
      status = 'saving'
      emit()
      try {
        const ok = await scope.mutate(ops, s.revision)
        saving = false
        if (!ok) {
          status = 'error'
          emit()
          return
        }
        staged = {}
        status = 'saved'
        emit()
      } catch {
        // mutate 传输失败：保留暂存值并标记失败，等待用户重试
        saving = false
        status = 'error'
        emit()
      }
    },
    discard: () => {
      if (saving) return
      staged = {}
      if (status === 'saved' || status === 'error') status = ''
      emit()
    },
  }
  return model
}
