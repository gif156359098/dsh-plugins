export type DiscoveryMode = 'on-demand' | 'eager'

export interface FastshConfig {
  readonly persistent?: boolean
  readonly fastshPath?: string
  readonly discoveryMode?: string
  readonly replaceOfficialTools?: boolean
  readonly preserveOfficialBash?: boolean
  readonly timeoutMs?: number
}

export type FastshField =
  | 'persistent'
  | 'fastshPath'
  | 'discoveryMode'
  | 'replaceOfficialTools'
  | 'preserveOfficialBash'
  | 'timeoutMs'
export type ConfigStatus = '' | 'saving' | 'saved' | 'error'

export const DEFAULT_PERSISTENT = true
export const DEFAULT_FASTSH_PATH = ''
export const DEFAULT_DISCOVERY_MODE: DiscoveryMode = 'eager'
export const DEFAULT_REPLACE_OFFICIAL_TOOLS = false
export const DEFAULT_PRESERVE_OFFICIAL_BASH = false
export const DEFAULT_TIMEOUT_MS = 60000
export const MIN_TIMEOUT_MS = 1000
export const MAX_TIMEOUT_MS = 1800000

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
  mutate(ops: readonly SettingsPathOp[], expectedRevision?: number): Promise<boolean>
}

export interface FastshConfigValues {
  persistent: boolean
  fastshPath: string
  discoveryMode: DiscoveryMode
  replaceOfficialTools: boolean
  preserveOfficialBash: boolean
  timeoutMs: number
}

export interface FastshConfigSnapshot {
  ready: boolean
  writable: boolean
  values: FastshConfigValues
  texts: { fastshPath: string; timeoutMs: string }
  overridden: Readonly<Record<FastshField, boolean>>
  invalid: { timeoutMs: boolean }
  dirty: boolean
  status: ConfigStatus
}

export interface FastshConfigModel {
  getSnapshot(): FastshConfigSnapshot
  subscribe(listener: () => void): () => void
  setPersistent(value: boolean): void
  setText(field: 'fastshPath' | 'timeoutMs', text: string): void
  setDiscoveryMode(value: DiscoveryMode): void
  setReplaceOfficialTools(value: boolean): void
  setPreserveOfficialBash(value: boolean): void
  reset(field: FastshField): void
  save(): Promise<void>
  discard(): void
}

const FIELDS: readonly FastshField[] = [
  'persistent',
  'fastshPath',
  'discoveryMode',
  'replaceOfficialTools',
  'preserveOfficialBash',
  'timeoutMs',
]

const CLEAR = Symbol('clear')

type StagedValue = boolean | string | typeof CLEAR

function objectOf(value: unknown): FastshConfig {
  return value !== null && typeof value === 'object' ? (value as FastshConfig) : {}
}

function readPersistent(value: FastshConfig): boolean {
  return value.persistent !== false
}

function readPath(value: FastshConfig): string {
  return typeof value.fastshPath === 'string' ? value.fastshPath : DEFAULT_FASTSH_PATH
}

function readMode(value: FastshConfig): DiscoveryMode {
  if (value.discoveryMode === 'on-demand' || value.discoveryMode === 'eager') {
    return value.discoveryMode
  }
  return DEFAULT_DISCOVERY_MODE
}

function readReplaceOfficialTools(value: FastshConfig): boolean {
  return value.replaceOfficialTools === true
}

function readPreserveOfficialBash(value: FastshConfig): boolean {
  return value.preserveOfficialBash === true
}

function readTimeout(value: FastshConfig): number {
  if (typeof value.timeoutMs !== 'number' || !Number.isFinite(value.timeoutMs))
    return DEFAULT_TIMEOUT_MS
  return Math.min(MAX_TIMEOUT_MS, Math.max(MIN_TIMEOUT_MS, Math.floor(value.timeoutMs)))
}

function parseTimeout(text: string): number | undefined {
  if (!/^\d+$/.test(text.trim())) return undefined
  const parsed = Number(text.trim())
  if (!Number.isFinite(parsed) || parsed < MIN_TIMEOUT_MS || parsed > MAX_TIMEOUT_MS)
    return undefined
  return Math.floor(parsed)
}

/**
 * Staged form over the dsh-fastsh settings namespace: edits stay local until save,
 * which writes only fields whose effective value would change in one revision-fenced
 * mutate. `dirty` compares values, so changing a field and changing it back is clean;
 * a rejected or failed write keeps the staged values and reports `error`.
 */
export function createConfigModel(scope: SettingsScopeLike): FastshConfigModel {
  const listeners = new Set<() => void>()
  const staged = new Map<FastshField, StagedValue>()
  let stagedRevision: number | undefined
  let status: ConfigStatus = ''
  let snapshot: FastshConfigSnapshot
  let scopeOff: (() => void) | undefined

  const stored = (user: FastshConfig, field: FastshField): boolean => Object.hasOwn(user, field)

  const planOf = (s: ReturnType<SettingsScopeLike['getSnapshot']>): SettingsPathOp[] => {
    const value = objectOf(s.value)
    const user = objectOf(s.user)
    const ops: SettingsPathOp[] = []
    for (const field of FIELDS) {
      if (!staged.has(field)) continue
      const next = staged.get(field)
      if (next === CLEAR) {
        if (stored(user, field)) ops.push({ op: 'unset', path: [field] })
        continue
      }
      if (next === undefined) continue
      if (
        field === 'persistent' ||
        field === 'replaceOfficialTools' ||
        field === 'preserveOfficialBash'
      ) {
        const current =
          field === 'persistent'
            ? readPersistent(value)
            : field === 'replaceOfficialTools'
              ? readReplaceOfficialTools(value)
              : readPreserveOfficialBash(value)
        if (typeof next === 'boolean' && next !== current) {
          ops.push({ op: 'set', path: [field], value: next })
        }
      } else if (field === 'fastshPath') {
        if (typeof next === 'string' && next !== readPath(value)) {
          ops.push({ op: 'set', path: [field], value: next })
        }
      } else if (field === 'discoveryMode') {
        if (typeof next === 'string' && next !== readMode(value)) {
          ops.push({ op: 'set', path: [field], value: next })
        }
      } else if (typeof next === 'string') {
        const parsed = parseTimeout(next)
        if (parsed !== undefined && parsed !== readTimeout(value)) {
          ops.push({ op: 'set', path: [field], value: parsed })
        }
      }
    }
    return ops
  }

  const compute = (): FastshConfigSnapshot => {
    const s = scope.getSnapshot()
    const value = objectOf(s.value)
    const base = objectOf(s.base)
    const user = objectOf(s.user)
    const overridden = {} as Record<FastshField, boolean>
    for (const field of FIELDS) {
      const next = staged.get(field)
      if (next === undefined) overridden[field] = stored(user, field)
      else overridden[field] = next !== CLEAR
    }
    const pick = <T>(field: FastshField, read: (v: FastshConfig) => T): T => {
      const next = staged.get(field)
      if (next === CLEAR) return read(base)
      if (next === undefined) return read(value)
      return next as T
    }
    const persistent = pick<boolean>('persistent', readPersistent)
    const replaceOfficialTools = pick<boolean>('replaceOfficialTools', readReplaceOfficialTools)
    const preserveOfficialBash = pick<boolean>('preserveOfficialBash', readPreserveOfficialBash)
    const fastshPathStaged = staged.get('fastshPath')
    const fastshPath =
      typeof fastshPathStaged === 'string'
        ? fastshPathStaged
        : readPath(fastshPathStaged === CLEAR ? base : value)
    const modeStaged = staged.get('discoveryMode')
    const discoveryMode: DiscoveryMode =
      modeStaged === 'eager' || modeStaged === 'on-demand'
        ? modeStaged
        : readMode(modeStaged === CLEAR ? base : value)
    const timeoutStaged = staged.get('timeoutMs')
    const timeoutText =
      typeof timeoutStaged === 'string'
        ? timeoutStaged
        : String(readTimeout(timeoutStaged === CLEAR ? base : value))
    const timeoutMs = parseTimeout(timeoutText) ?? readTimeout(value)
    return {
      ready: s.status === 'ready',
      writable: s.writable,
      values: {
        persistent,
        fastshPath,
        discoveryMode,
        replaceOfficialTools,
        preserveOfficialBash,
        timeoutMs,
      },
      texts: { fastshPath, timeoutMs: timeoutText },
      overridden,
      invalid: { timeoutMs: parseTimeout(timeoutText) === undefined },
      dirty: planOf(s).length > 0,
      status,
    }
  }

  const publish = (): void => {
    snapshot = compute()
    for (const listener of listeners) listener()
  }

  snapshot = compute()

  const stage = (field: FastshField, value: StagedValue): void => {
    if (status === 'saving') return
    if (stagedRevision === undefined) stagedRevision = scope.getSnapshot().revision
    staged.set(field, value)
    status = ''
    publish()
  }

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
    setPersistent: (value) => stage('persistent', value),
    setText: (field, text) => stage(field, text),
    setDiscoveryMode: (value) => stage('discoveryMode', value),
    setReplaceOfficialTools: (value) => stage('replaceOfficialTools', value),
    setPreserveOfficialBash: (value) => stage('preserveOfficialBash', value),
    reset: (field) => {
      const s = scope.getSnapshot()
      if (stored(objectOf(s.user), field)) stage(field, CLEAR)
      else {
        if (status === 'saving') return
        staged.delete(field)
        status = ''
        publish()
      }
    },
    save: async () => {
      if (status === 'saving') return
      const s = scope.getSnapshot()
      if (s.status !== 'ready' || !s.writable) return
      if (compute().invalid.timeoutMs) return
      const ops = planOf(s)
      if (ops.length === 0) return
      const expectedRevision = stagedRevision
      status = 'saving'
      publish()
      try {
        const accepted = await scope.mutate(ops, expectedRevision)
        if (!accepted) throw new Error('dsh-fastsh: settings write refused')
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
