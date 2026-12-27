import { DEFAULT_PHRASES_EN, DEFAULT_PHRASES_ZH, parsePhrases } from './phrases.js'

export type CardStatus = '' | 'saving' | 'saved' | 'error'

/** Schema 默认定时刷新间隔（秒）——与 host Config 的默认值保持一致。 */
export const DEFAULT_REFRESH_INTERVAL = 30

/** 校验并解析间隔输入：空或非 0–3600 整数 → null（invalid）。 */
export function parseInterval(text: string): number | null {
  if (text.trim() === '') return null
  if (!/^\d+$/.test(text.trim())) return null
  const n = Number(text.trim())
  if (n > 3600) return null
  return n
}

/** 按 locale 选择内置短语列表（与 host resolvePhrases 的选择逻辑一致）。 */
export function builtinFor(locale: 'zh' | 'en'): readonly string[] {
  return locale === 'zh' ? DEFAULT_PHRASES_ZH : DEFAULT_PHRASES_EN
}

/**
 * 归一化短语列表：空列表、或与内置列表逐项完全相同 → []（视为未自定义，
 * 保持「空 = 内置」语义）；否则复制返回原列表。
 */
export function effectivePhrases(list: readonly string[], builtin: readonly string[]): string[] {
  if (list.length === 0) return []
  if (list.length === builtin.length && list.every((p, i) => p === builtin[i])) return []
  return [...list]
}

/** 输入框显示文本：空列表 → 内置列表 join('\n')；否则原列表 join('\n')。 */
export function displayText(list: readonly string[], builtin: readonly string[]): string {
  return (list.length > 0 ? list : builtin).join('\n')
}

export interface CardModelSnapshot {
  ready: boolean
  writable: boolean
  enabled: boolean
  phrasesText: string
  /** true = 当前输入框内容解析后为空或等于内置列表（即仍在使用内置默认短语）。 */
  usingBuiltinPhrases: boolean
  refreshIntervalText: string
  refreshIntervalInvalid: boolean
  enabledOverridden: boolean
  phrasesOverridden: boolean
  intervalOverridden: boolean
  /** True when staged edits would produce a write (or an invalid draft). */
  dirty: boolean
  status: CardStatus
}

export interface CardModel {
  getSnapshot(): CardModelSnapshot
  subscribe(listener: () => void): () => void
  setEnabled(value: boolean): void
  setPhrasesText(value: string): void
  setRefreshIntervalText(value: string): void
  save(): Promise<void>
  /** Stage clears for every field (fall back to the composition layer). */
  reset(): void
  /** Stage a clear for the enabled field only. */
  resetEnabled(): void
  /** Stage a clear for the phrases field only. */
  resetPhrases(): void
  /** Stage a clear for the refresh interval field. */
  resetInterval(): void
  /** Drop staged edits and re-read committed settings. */
  discard(): void
}

/** 设置值的 JSON 形状（对齐官方 ConfigForm.mutate 的 JsonValue）。 */
export type SettingsJsonValue =
  string | number | boolean | null | SettingsJsonValue[] | { [key: string]: SettingsJsonValue }

/** 单次 atomic mutate 里的一条路径操作。 */
export type SettingsPathOp =
  { op: 'set'; path: string[]; value: SettingsJsonValue } | { op: 'unset'; path: string[] }

/** Structural subset of the official ConfigForm the card model needs (testable without cordis). */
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

type StagedFlag = { kind: 'set'; value: boolean } | { kind: 'clear' }
type StagedText = { kind: 'set'; text: string } | { kind: 'clear' }

interface ConfigValue {
  enabled?: boolean
  phrases?: string[]
  refreshInterval?: number
}

function objectOf(value: unknown): ConfigValue {
  return value !== null && typeof value === 'object' ? (value as ConfigValue) : {}
}

function sameList(a: readonly string[], b: readonly string[]): boolean {
  return a.length === b.length && a.every((item, index) => item === b[index])
}

/**
 * Staged form over the `dsh-turn-status` settings namespace: edits stay local
 * until save, which writes only fields that would actually change in one
 * revision-fenced `mutate`. A rejected or failed write keeps the staged values
 * and reports `error`; the next edit clears that failure.
 *
 * Fields are read from the scope live; untouched fields follow external
 * publishes, while staged edits keep their draft values. Reset controls stage
 * a `clear`, which saves as `unset` only when the user layer actually stores
 * that field. `dirty` is the official plan: only writes/invalid drafts count,
 * so editing a value back to the committed one returns clean.
 */
export function createCardModel(scope: SettingsScopeLike, locale: 'zh' | 'en' = 'zh'): CardModel {
  const builtin = builtinFor(locale)
  const effective = (text: string): string[] => effectivePhrases(parsePhrases(text), builtin)
  const usingBuiltin = (text: string): boolean => effective(text).length === 0
  const listeners = new Set<() => void>()
  let stagedEnabled: StagedFlag | null = null
  let stagedPhrases: StagedText | null = null
  let stagedInterval: StagedText | null = null
  let stagedRevision: number | undefined
  let status: CardStatus = ''
  let snapshot: CardModelSnapshot
  let scopeOff: (() => void) | undefined

  const stored = (user: ConfigValue, field: keyof ConfigValue): boolean =>
    Object.hasOwn(user, field)

  const planOf = (
    s: ReturnType<SettingsScopeLike['getSnapshot']>,
  ): {
    ops: SettingsPathOp[]
    invalid: boolean
  } => {
    const value = objectOf(s.value)
    const user = objectOf(s.user)
    const ops: SettingsPathOp[] = []
    let invalid = false

    if (stagedEnabled !== null) {
      if (stagedEnabled.kind === 'clear') {
        if (stored(user, 'enabled')) ops.push({ op: 'unset', path: ['enabled'] })
      } else if (stagedEnabled.value !== (value.enabled ?? true)) {
        ops.push({ op: 'set', path: ['enabled'], value: stagedEnabled.value })
      }
    }

    if (stagedPhrases !== null) {
      if (stagedPhrases.kind === 'clear') {
        if (stored(user, 'phrases')) ops.push({ op: 'unset', path: ['phrases'] })
      } else {
        const next = effective(stagedPhrases.text)
        const committed = effectivePhrases(
          Array.isArray(value.phrases) ? value.phrases : [],
          builtin,
        )
        if (!sameList(next, committed)) {
          ops.push({ op: 'set', path: ['phrases'], value: next })
        }
      }
    }

    if (stagedInterval !== null) {
      if (stagedInterval.kind === 'clear') {
        if (stored(user, 'refreshInterval')) ops.push({ op: 'unset', path: ['refreshInterval'] })
      } else {
        const interval = parseInterval(stagedInterval.text)
        if (interval === null) invalid = true
        else if (
          stagedInterval.text !== String(value.refreshInterval ?? DEFAULT_REFRESH_INTERVAL)
        ) {
          ops.push({ op: 'set', path: ['refreshInterval'], value: interval })
        }
      }
    }

    return { ops, invalid }
  }

  const compute = (): CardModelSnapshot => {
    const s = scope.getSnapshot()
    const ready = s.status === 'ready'
    const value = objectOf(s.value)
    const base = objectOf(s.base)
    const user = objectOf(s.user)
    const enabled =
      stagedEnabled === null
        ? (value.enabled ?? true)
        : stagedEnabled.kind === 'clear'
          ? (base.enabled ?? true)
          : stagedEnabled.value
    const phrasesText =
      stagedPhrases === null
        ? displayText(value.phrases ?? [], builtin)
        : stagedPhrases.kind === 'clear'
          ? displayText(base.phrases ?? [], builtin)
          : stagedPhrases.text
    const refreshIntervalText =
      stagedInterval === null
        ? String(value.refreshInterval ?? DEFAULT_REFRESH_INTERVAL)
        : stagedInterval.kind === 'clear'
          ? String(base.refreshInterval ?? DEFAULT_REFRESH_INTERVAL)
          : stagedInterval.text
    const plan = planOf(s)
    return {
      ready,
      writable: s.writable,
      enabled,
      phrasesText,
      usingBuiltinPhrases: usingBuiltin(phrasesText),
      refreshIntervalText,
      refreshIntervalInvalid: plan.invalid,
      enabledOverridden:
        stagedEnabled === null ? stored(user, 'enabled') : stagedEnabled.kind === 'set',
      phrasesOverridden:
        stagedPhrases === null ? stored(user, 'phrases') : stagedPhrases.kind === 'set',
      intervalOverridden:
        stagedInterval === null ? stored(user, 'refreshInterval') : stagedInterval.kind === 'set',
      dirty: plan.ops.length > 0 || plan.invalid,
      status,
    }
  }

  const publish = (): void => {
    snapshot = compute()
    for (const listener of listeners) listener()
  }

  snapshot = compute()

  const stage = (apply: () => void): void => {
    if (status === 'saving') return
    if (stagedRevision === undefined) stagedRevision = scope.getSnapshot().revision
    apply()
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
    setEnabled: (value) => {
      stage(() => {
        stagedEnabled = { kind: 'set', value }
      })
    },
    setPhrasesText: (value) => {
      stage(() => {
        stagedPhrases = { kind: 'set', text: value }
      })
    },
    setRefreshIntervalText: (value) => {
      stage(() => {
        stagedInterval = { kind: 'set', text: value }
      })
    },
    save: async () => {
      if (status === 'saving') return
      const s = scope.getSnapshot()
      if (s.status !== 'ready' || !s.writable) return
      const plan = planOf(s)
      if (plan.invalid || plan.ops.length === 0) return
      const ops = plan.ops
      const expectedRevision = stagedRevision
      status = 'saving'
      publish()
      try {
        const accepted = await scope.mutate(ops, expectedRevision)
        if (!accepted) throw new Error('turn-status: settings write refused')
        stagedEnabled = null
        stagedPhrases = null
        stagedInterval = null
        stagedRevision = undefined
        status = 'saved'
        publish()
      } catch {
        status = 'error'
        publish()
      }
    },
    reset: () => {
      stage(() => {
        stagedEnabled = { kind: 'clear' }
        stagedPhrases = { kind: 'clear' }
        stagedInterval = { kind: 'clear' }
      })
    },
    resetEnabled: () => {
      stage(() => {
        stagedEnabled = { kind: 'clear' }
      })
    },
    resetPhrases: () => {
      stage(() => {
        stagedPhrases = { kind: 'clear' }
      })
    },
    resetInterval: () => {
      stage(() => {
        stagedInterval = { kind: 'clear' }
      })
    },
    discard: () => {
      stagedEnabled = null
      stagedPhrases = null
      stagedInterval = null
      stagedRevision = undefined
      status = ''
      publish()
    },
  }
}
