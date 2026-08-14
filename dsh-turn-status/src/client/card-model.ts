import { parsePhrases } from './phrases.js'

export type CardStatus = '' | 'saving' | 'saved' | 'error'

export interface CardModelSnapshot {
  ready: boolean
  writable: boolean
  enabled: boolean
  phrasesText: string
  enabledOverridden: boolean
  phrasesOverridden: boolean
  status: CardStatus
}

export interface CardModel {
  getSnapshot(): CardModelSnapshot
  subscribe(listener: () => void): () => void
  setEnabled(value: boolean): void
  setPhrasesText(value: string): void
  save(): Promise<void>
  reset(): void
}

/** Structural subset of SettingsScope the card model needs (testable without cordis). */
export interface SettingsScopeLike {
  getSnapshot(): { status: string; value?: unknown; user?: unknown; writable: boolean }
  subscribe(listener: () => void): () => void
  set(field: string, value: unknown): Promise<unknown>
}

/**
 * Staged form over the `turn-status` settings scope: edits stay local until
 * save, which writes both fields through scope.set; a rejected write keeps
 * the staged values and reports `error`. Re-seeds staged state once when the
 * scope transitions loading -> ready (mirrors dsh-at-file's card).
 */
export function createCardModel(scope: SettingsScopeLike): CardModel {
  const listeners = new Set<() => void>()
  let snapshot: CardModelSnapshot
  let seeded = false

  const read = (): CardModelSnapshot => {
    const s = scope.getSnapshot()
    const ready = s.status === 'ready'
    const value = (s.value ?? {}) as { enabled?: boolean; phrases?: string[] }
    const user = (s.user ?? {}) as Record<string, unknown>
    return {
      ready,
      writable: s.writable,
      enabled: value.enabled ?? true,
      phrasesText: (value.phrases ?? []).join('\n'),
      enabledOverridden: Object.hasOwn(user, 'enabled'),
      phrasesOverridden: Object.hasOwn(user, 'phrases'),
      status: '',
    }
  }

  const publish = (): void => {
    for (const listener of listeners) listener()
  }

  snapshot = read()

  const seedIfReady = (): void => {
    if (!seeded && scope.getSnapshot().status === 'ready') {
      seeded = true
      snapshot = { ...read(), status: snapshot.status }
      publish()
    }
  }

  return {
    getSnapshot: () => snapshot,
    subscribe: (listener) => {
      listeners.add(listener)
      const off = scope.subscribe(() => {
        seedIfReady()
        const s = scope.getSnapshot()
        snapshot = {
          ...snapshot,
          ready: s.status === 'ready',
          writable: s.writable,
          enabledOverridden: Object.hasOwn(s.user ?? {}, 'enabled'),
          phrasesOverridden: Object.hasOwn(s.user ?? {}, 'phrases'),
        }
        publish()
      })
      return () => { listeners.delete(listener); off() }
    },
    setEnabled: (value) => { snapshot = { ...snapshot, enabled: value, status: '' }; publish() },
    setPhrasesText: (value) => { snapshot = { ...snapshot, phrasesText: value, status: '' }; publish() },
    save: async () => {
      if (snapshot.status === 'saving') return
      snapshot = { ...snapshot, status: 'saving' }; publish()
      try {
        await scope.set('enabled', snapshot.enabled)
        await scope.set('phrases', parsePhrases(snapshot.phrasesText))
        snapshot = { ...snapshot, status: 'saved' }; publish()
      } catch {
        snapshot = { ...snapshot, status: 'error' }; publish()
      }
    },
    reset: () => { snapshot = { ...snapshot, enabled: true, phrasesText: '', status: '' }; publish() },
  }
}
