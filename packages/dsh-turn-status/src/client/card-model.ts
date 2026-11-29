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
  /** True when staged edits diverge from the committed settings. */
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
  /** Stage defaults for every field (enabled=true, phrases empty, interval 30). */
  reset(): void
  /** Stage the default for the enabled field only. */
  resetEnabled(): void
  /** Stage the default for the phrases field only. */
  resetPhrases(): void
  /** Stage the default refresh interval. */
  resetInterval(): void
  /** Drop staged edits and re-read committed settings. */
  discard(): void
}

/**
 * 设置值的 JSON 形状。0.2.2-rc.5 的 `ConfigForm.mutate` 把 ops 的 value 收窄成
 * `JsonValue`（rc.1 时是 `unknown`），结构替身必须同宽，否则传不进官方 mutate。
 */
export type SettingsJsonValue =
  string | number | boolean | null | SettingsJsonValue[] | { [key: string]: SettingsJsonValue }

/** Structural subset of the official ConfigForm the card model needs (testable without cordis). */
export interface SettingsScopeLike {
  getSnapshot(): { status: string; value?: unknown; user?: unknown; writable: boolean }
  subscribe(listener: () => void): () => void
  /**
   * 0.1.7-alpha.1 的写入面：`ConfigForm.mutate` 一次提交**有序的、单一 revision 栅栏**
   * 的原子写入（取代旧的逐字段 `set(field, value)`）；host 拒绝时 resolve false，
   * 传输失败才 reject。
   */
  mutate(ops: readonly { op: 'set'; path: string[]; value: SettingsJsonValue }[]): Promise<boolean>
}

interface Baseline {
  enabled: boolean
  phrasesText: string
  refreshIntervalText: string
}

/**
 * Staged form over the `dsh-turn-status` settings namespace: edits stay local
 * until save, which writes all three fields in one `mutate`; a rejected or
 * failed write keeps the staged values and reports `error`. Seeding happens only on an actual
 * loading/unavailable -> ready transition — never on a later publish while
 * already ready, which would clobber staged edits (regression-tested).
 * `dirty` compares staged values against the committed baseline (the scope's
 * current value); the baseline refreshes on seed, discard, external publishes
 * and successful saves.
 */
export function createCardModel(scope: SettingsScopeLike, locale: 'zh' | 'en' = 'zh'): CardModel {
  const builtin = builtinFor(locale)
  /** 文本对应的有效短语列表（空/内置 → []）。 */
  const effective = (text: string): string[] => effectivePhrases(parsePhrases(text), builtin)
  /** 文本是否仍在使用内置默认短语。 */
  const usingBuiltin = (text: string): boolean => effective(text).length === 0
  const listeners = new Set<() => void>()
  let snapshot: CardModelSnapshot
  let baseline: Baseline
  let seeded = false
  let previousStatus = scope.getSnapshot().status

  const readBaseline = (s: { value?: unknown }): Baseline => {
    const value = (s.value ?? {}) as {
      enabled?: boolean
      phrases?: string[]
      refreshInterval?: number
    }
    return {
      enabled: value.enabled ?? true,
      phrasesText: (value.phrases ?? []).join('\n'),
      refreshIntervalText: String(value.refreshInterval ?? DEFAULT_REFRESH_INTERVAL),
    }
  }

  const read = (): CardModelSnapshot => {
    const s = scope.getSnapshot()
    const ready = s.status === 'ready'
    const value = (s.value ?? {}) as {
      enabled?: boolean
      phrases?: string[]
      refreshInterval?: number
    }
    const user = (s.user ?? {}) as Record<string, unknown>
    const phrasesText = displayText(value.phrases ?? [], builtin)
    return {
      ready,
      writable: s.writable,
      enabled: value.enabled ?? true,
      phrasesText,
      usingBuiltinPhrases: usingBuiltin(phrasesText),
      refreshIntervalText: String(value.refreshInterval ?? DEFAULT_REFRESH_INTERVAL),
      refreshIntervalInvalid: false,
      enabledOverridden: Object.hasOwn(user, 'enabled'),
      phrasesOverridden: Object.hasOwn(user, 'phrases'),
      intervalOverridden: Object.hasOwn(user, 'refreshInterval'),
      dirty: false,
      status: '',
    }
  }

  const publish = (): void => {
    for (const listener of listeners) listener()
  }

  /** Recompute dirty from staged values vs the committed baseline. */
  const syncDirty = (): void => {
    const staged = effective(snapshot.phrasesText).join('\n')
    const committed = effective(baseline.phrasesText).join('\n')
    snapshot = {
      ...snapshot,
      dirty:
        snapshot.enabled !== baseline.enabled ||
        staged !== committed ||
        snapshot.refreshIntervalText !== baseline.refreshIntervalText,
    }
  }

  snapshot = read()
  baseline = readBaseline(scope.getSnapshot())
  syncDirty()
  // Scope already ready at mount: the initial read is the seed; mark it so a
  // later publish (save settlement, failure reload) never re-seeds over the
  // user's staged edits.
  if (previousStatus === 'ready') seeded = true

  return {
    getSnapshot: () => snapshot,
    subscribe: (listener) => {
      listeners.add(listener)
      const off = scope.subscribe(() => {
        const status = scope.getSnapshot().status
        if (!seeded && previousStatus !== 'ready' && status === 'ready') {
          seeded = true
          baseline = readBaseline(scope.getSnapshot())
          snapshot = { ...read(), status: snapshot.status }
          syncDirty()
          publish()
        }
        previousStatus = status
        const s = scope.getSnapshot()
        snapshot = {
          ...snapshot,
          ready: s.status === 'ready',
          writable: s.writable,
          enabledOverridden: Object.hasOwn(s.user ?? {}, 'enabled'),
          phrasesOverridden: Object.hasOwn(s.user ?? {}, 'phrases'),
          intervalOverridden: Object.hasOwn(s.user ?? {}, 'refreshInterval'),
        }
        baseline = readBaseline(s)
        syncDirty()
        publish()
      })
      return () => {
        listeners.delete(listener)
        off()
      }
    },
    setEnabled: (value) => {
      snapshot = { ...snapshot, enabled: value, status: '' }
      syncDirty()
      publish()
    },
    setPhrasesText: (value) => {
      snapshot = {
        ...snapshot,
        phrasesText: value,
        usingBuiltinPhrases: usingBuiltin(value),
        status: '',
      }
      syncDirty()
      publish()
    },
    setRefreshIntervalText: (value) => {
      snapshot = {
        ...snapshot,
        refreshIntervalText: value,
        refreshIntervalInvalid: parseInterval(value) === null,
        status: '',
      }
      syncDirty()
      publish()
    },
    save: async () => {
      if (snapshot.status === 'saving') return
      const interval = parseInterval(snapshot.refreshIntervalText)
      if (interval === null) return // invalid input blocks saving (card disables the button)
      // Capture the full write set before the first await: inputs stay enabled
      // during 'saving', so lazy reads across awaits would mix generations
      // (old enabled + new phrases) if the user edits mid-save.
      const enabled = snapshot.enabled
      const phrases = effective(snapshot.phrasesText)
      snapshot = { ...snapshot, status: 'saving' }
      publish()
      try {
        // 三个字段一次写入：官方 mutate 是单次 revision 栅栏的原子提交，
        // 拒绝（false）与传输失败（reject）都要落回 error 并保留暂存值。
        const accepted = await scope.mutate([
          { op: 'set', path: ['enabled'], value: enabled },
          { op: 'set', path: ['phrases'], value: phrases },
          { op: 'set', path: ['refreshInterval'], value: interval },
        ])
        if (!accepted) throw new Error('turn-status: settings write refused')
        // Normalize the staged text to the parsed form so the card settles
        // clean (dirty=false); 空/内置 → 显示内置文本。
        const phrasesText = displayText(phrases, builtin)
        const refreshIntervalText = String(interval)
        snapshot = {
          ...snapshot,
          enabled,
          phrasesText,
          usingBuiltinPhrases: phrases.length === 0,
          refreshIntervalText,
          status: 'saved',
        }
        baseline = { enabled, phrasesText, refreshIntervalText }
        syncDirty()
        publish()
      } catch {
        snapshot = { ...snapshot, status: 'error' }
        publish()
      }
    },
    reset: () => {
      snapshot = {
        ...snapshot,
        enabled: true,
        phrasesText: displayText([], builtin),
        usingBuiltinPhrases: true,
        refreshIntervalText: String(DEFAULT_REFRESH_INTERVAL),
        refreshIntervalInvalid: false,
        status: '',
      }
      syncDirty()
      publish()
    },
    resetEnabled: () => {
      snapshot = { ...snapshot, enabled: true, status: '' }
      syncDirty()
      publish()
    },
    resetPhrases: () => {
      snapshot = {
        ...snapshot,
        phrasesText: displayText([], builtin),
        usingBuiltinPhrases: true,
        status: '',
      }
      syncDirty()
      publish()
    },
    resetInterval: () => {
      snapshot = {
        ...snapshot,
        refreshIntervalText: String(DEFAULT_REFRESH_INTERVAL),
        refreshIntervalInvalid: false,
        status: '',
      }
      syncDirty()
      publish()
    },
    discard: () => {
      snapshot = { ...read(), status: '' }
      baseline = readBaseline(scope.getSnapshot())
      syncDirty()
      publish()
    },
  }
}
