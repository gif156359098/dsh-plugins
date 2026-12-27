export interface NavigationConfig {
  readonly autoClassify?: boolean
  readonly showTags?: boolean
  readonly showRowMenu?: boolean
}

export type ConfigField = keyof NavigationConfig
export type ConfigStatus = '' | 'saving' | 'saved' | 'error'

/** 设置值的 JSON 形状（对齐官方 ConfigForm.mutate 的 JsonValue）。 */
export type SettingsJsonValue =
  string | number | boolean | null | SettingsJsonValue[] | { [key: string]: SettingsJsonValue }

/** 单次 atomic mutate 里的一条路径操作。 */
export type SettingsPathOp =
  { op: 'set'; path: string[]; value: SettingsJsonValue } | { op: 'unset'; path: string[] }

/** Structural subset of the official ConfigForm the config model needs (testable without cordis). */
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
  /**
   * 单次原子写入：所有 op 共享一个 revision 栅栏与恢复读；
   * host 拒绝时 resolve false，传输失败才 reject。
   */
  mutate(ops: readonly SettingsPathOp[], expectedRevision?: number): Promise<boolean>
}

export interface ConfigModelSnapshot {
  ready: boolean
  writable: boolean
  values: Readonly<Record<ConfigField, boolean>>
  overridden: Readonly<Record<ConfigField, boolean>>
  /** True only when the staged edits would write at least one field. */
  dirty: boolean
  status: ConfigStatus
}

export interface ConfigModel {
  getSnapshot(): ConfigModelSnapshot
  subscribe(listener: () => void): () => void
  set(field: ConfigField, value: boolean): void
  save(): Promise<void>
  discard(): void
}

const FIELDS: readonly ConfigField[] = ['autoClassify', 'showTags', 'showRowMenu']

interface ConfigValue {
  autoClassify?: boolean
  showTags?: boolean
  showRowMenu?: boolean
}

function objectOf(value: unknown): ConfigValue {
  return value !== null && typeof value === 'object' ? (value as ConfigValue) : {}
}

/**
 * Staged form over the session-navigation settings namespace: edits stay local
 * until save, which writes only fields whose effective value would change in one
 * revision-fenced mutate. `dirty` compares values, so switching a toggle and
 * switching it back is clean; a rejected or failed write keeps the staged values
 * and reports `error`, and the next edit clears that failure.
 */
export function createConfigModel(scope: SettingsScopeLike): ConfigModel {
  const listeners = new Set<() => void>()
  const staged = new Map<ConfigField, boolean | 'clear'>()
  let stagedRevision: number | undefined
  let status: ConfigStatus = ''
  let snapshot: ConfigModelSnapshot
  let scopeOff: (() => void) | undefined

  const read = (field: ConfigField, value: ConfigValue): boolean => value[field] !== false

  const stored = (user: ConfigValue, field: ConfigField): boolean => Object.hasOwn(user, field)

  const planOf = (s: ReturnType<SettingsScopeLike['getSnapshot']>): SettingsPathOp[] => {
    const value = objectOf(s.value)
    const user = objectOf(s.user)
    const ops: SettingsPathOp[] = []
    for (const field of FIELDS) {
      if (!staged.has(field)) continue
      const next = staged.get(field)
      if (next === 'clear') {
        if (stored(user, field)) ops.push({ op: 'unset', path: [field] })
      } else if (next !== undefined && next !== read(field, value)) {
        ops.push({ op: 'set', path: [field], value: next })
      }
    }
    return ops
  }

  const compute = (): ConfigModelSnapshot => {
    const s = scope.getSnapshot()
    const value = objectOf(s.value)
    const base = objectOf(s.base)
    const user = objectOf(s.user)
    const values = {} as Record<ConfigField, boolean>
    const overridden = {} as Record<ConfigField, boolean>
    for (const field of FIELDS) {
      const next = staged.get(field)
      if (next === undefined) {
        values[field] = read(field, value)
        overridden[field] = stored(user, field)
      } else if (next === 'clear') {
        values[field] = read(field, base)
        overridden[field] = false
      } else {
        values[field] = next
        overridden[field] = true
      }
    }
    return {
      ready: s.status === 'ready',
      writable: s.writable,
      values,
      overridden,
      dirty: planOf(s).length > 0,
      status,
    }
  }

  const publish = (): void => {
    snapshot = compute()
    for (const listener of listeners) listener()
  }

  snapshot = compute()

  return {
    getSnapshot: () => snapshot,
    subscribe: (listener) => {
      listeners.add(listener)
      if (scopeOff === undefined) {
        scopeOff = scope.subscribe(publish)
        snapshot = compute()
      }
      return () => {
        listeners.delete(listener)
        if (listeners.size === 0 && scopeOff !== undefined) {
          scopeOff()
          scopeOff = undefined
        }
      }
    },
    set: (field, value) => {
      if (status === 'saving') return
      if (stagedRevision === undefined) stagedRevision = scope.getSnapshot().revision
      staged.set(field, value)
      status = ''
      publish()
    },
    save: async () => {
      if (status === 'saving') return
      const s = scope.getSnapshot()
      if (s.status !== 'ready' || !s.writable) return
      const ops = planOf(s)
      if (ops.length === 0) return
      const expectedRevision = stagedRevision
      status = 'saving'
      publish()
      try {
        const accepted = await scope.mutate(ops, expectedRevision)
        if (!accepted) throw new Error('session-navigation: settings write refused')
        staged.clear()
        stagedRevision = undefined
        status = 'saved'
        publish()
      } catch {
        status = 'error'
        publish()
      }
    },
    discard: () => {
      staged.clear()
      stagedRevision = undefined
      status = ''
      publish()
    },
  }
}
