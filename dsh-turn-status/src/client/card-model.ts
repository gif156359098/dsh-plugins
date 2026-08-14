import { parsePhrases } from './phrases.js'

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

export interface CardModelSnapshot {
  ready: boolean
  writable: boolean
  enabled: boolean
  phrasesText: string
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

/** Structural subset of SettingsScope the card model needs (testable without cordis). */
export interface SettingsScopeLike {
  getSnapshot(): { status: string; value?: unknown; user?: unknown; writable: boolean }
  subscribe(listener: () => void): () => void
  set(field: string, value: unknown): Promise<unknown>
}

interface Baseline {
  enabled: boolean
  phrasesText: string
  refreshIntervalText: string
}

/**
 * Staged form over the `turn-status` settings scope: edits stay local until
 * save, which writes both fields through scope.set; a rejected write keeps
 * the staged values and reports `error`. Seeding happens only on an actual
 * loading/unavailable -> ready transition — never on a later publish while
 * already ready, which would clobber staged edits (regression-tested).
 * `dirty` compares staged values against the committed baseline (the scope's
 * current value); the baseline refreshes on seed, discard, external publishes
 * and successful saves.
 */
export function createCardModel(scope: SettingsScopeLike): CardModel {
  const listeners = new Set<() => void>()
  let snapshot: CardModelSnapshot
  let baseline: Baseline
  let seeded = false
  let previousStatus = scope.getSnapshot().status

  const readBaseline = (s: { value?: unknown }): Baseline => {
    const value = (s.value ?? {}) as { enabled?: boolean; phrases?: string[]; refreshInterval?: number }
    return {
      enabled: value.enabled ?? true,
      phrasesText: (value.phrases ?? []).join('\n'),
      refreshIntervalText: String(value.refreshInterval ?? DEFAULT_REFRESH_INTERVAL),
    }
  }

  const read = (): CardModelSnapshot => {
    const s = scope.getSnapshot()
    const ready = s.status === 'ready'
    const value = (s.value ?? {}) as { enabled?: boolean; phrases?: string[]; refreshInterval?: number }
    const user = (s.user ?? {}) as Record<string, unknown>
    return {
      ready,
      writable: s.writable,
      enabled: value.enabled ?? true,
      phrasesText: (value.phrases ?? []).join('\n'),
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
    snapshot = {
      ...snapshot,
      dirty: snapshot.enabled !== baseline.enabled
        || snapshot.phrasesText !== baseline.phrasesText
        || snapshot.refreshIntervalText !== baseline.refreshIntervalText,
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
      return () => { listeners.delete(listener); off() }
    },
    setEnabled: (value) => { snapshot = { ...snapshot, enabled: value, status: '' }; syncDirty(); publish() },
    setPhrasesText: (value) => { snapshot = { ...snapshot, phrasesText: value, status: '' }; syncDirty(); publish() },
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
      const phrases = parsePhrases(snapshot.phrasesText)
      snapshot = { ...snapshot, status: 'saving' }; publish()
      try {
        await scope.set('enabled', enabled)
        await scope.set('phrases', phrases)
        await scope.set('refreshInterval', interval)
        // Normalize the staged text to the parsed form so the card settles
        // clean (dirty=false) even if the user typed extra whitespace/blank
        // lines; the scope snapshot then matches the staged text.
        const phrasesText = phrases.join('\n')
        const refreshIntervalText = String(interval)
        snapshot = { ...snapshot, enabled, phrasesText, refreshIntervalText, status: 'saved' }
        baseline = { enabled, phrasesText, refreshIntervalText }
        syncDirty()
        publish()
      } catch {
        snapshot = { ...snapshot, status: 'error' }; publish()
      }
    },
    reset: () => {
      snapshot = {
        ...snapshot,
        enabled: true,
        phrasesText: '',
        refreshIntervalText: String(DEFAULT_REFRESH_INTERVAL),
        refreshIntervalInvalid: false,
        status: '',
      }
      syncDirty(); publish()
    },
    resetEnabled: () => { snapshot = { ...snapshot, enabled: true, status: '' }; syncDirty(); publish() },
    resetPhrases: () => { snapshot = { ...snapshot, phrasesText: '', status: '' }; syncDirty(); publish() },
    resetInterval: () => {
      snapshot = { ...snapshot, refreshIntervalText: String(DEFAULT_REFRESH_INTERVAL), refreshIntervalInvalid: false, status: '' }
      syncDirty(); publish()
    },
    discard: () => {
      snapshot = { ...read(), status: '' }
      baseline = readBaseline(scope.getSnapshot())
      syncDirty()
      publish()
    },
  }
}
