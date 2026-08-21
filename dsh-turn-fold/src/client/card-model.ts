export type CardStatus = '' | 'saving' | 'saved' | 'error'

export interface FoldCardModelSnapshot {
  ready: boolean
  writable: boolean
  enabled: boolean
  autoFold: boolean
  enabledOverridden: boolean
  autoFoldOverridden: boolean
  /** True when staged edits diverge from the committed settings. */
  dirty: boolean
  status: CardStatus
}

export interface FoldCardModel {
  getSnapshot(): FoldCardModelSnapshot
  subscribe(listener: () => void): () => void
  setEnabled(value: boolean): void
  setAutoFold(value: boolean): void
  save(): Promise<void>
  resetEnabled(): void
  resetAutoFold(): void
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
  autoFold: boolean
}

interface RawValue {
  enabled?: boolean
  autoFold?: boolean
}

export function createFoldCardModel(scope: SettingsScopeLike): FoldCardModel {
  const listeners = new Set<() => void>()
  let snapshot: FoldCardModelSnapshot
  let baseline: Baseline
  let seeded = false
  let previousStatus = scope.getSnapshot().status

  const readBaseline = (s: { value?: unknown }): Baseline => {
    const value = (s.value ?? {}) as RawValue
    return {
      enabled: value.enabled ?? true,
      autoFold: value.autoFold ?? true,
    }
  }

  const read = (): FoldCardModelSnapshot => {
    const s = scope.getSnapshot()
    const value = (s.value ?? {}) as RawValue
    const user = (s.user ?? {}) as Record<string, unknown>
    return {
      ready: s.status === 'ready',
      writable: s.writable,
      enabled: value.enabled ?? true,
      autoFold: value.autoFold ?? true,
      enabledOverridden: Object.hasOwn(user, 'enabled'),
      autoFoldOverridden: Object.hasOwn(user, 'autoFold'),
      dirty: false,
      status: '',
    }
  }

  const publish = (): void => {
    for (const listener of listeners) listener()
  }

  const syncDirty = (): void => {
    snapshot = {
      ...snapshot,
      dirty: snapshot.enabled !== baseline.enabled || snapshot.autoFold !== baseline.autoFold,
    }
  }

  snapshot = read()
  baseline = readBaseline(scope.getSnapshot())
  syncDirty()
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
          autoFoldOverridden: Object.hasOwn(s.user ?? {}, 'autoFold'),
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
    setAutoFold: (value) => {
      snapshot = { ...snapshot, autoFold: value, status: '' }
      syncDirty()
      publish()
    },
    save: async () => {
      if (snapshot.status === 'saving') return
      const enabled = snapshot.enabled
      const autoFold = snapshot.autoFold
      snapshot = { ...snapshot, status: 'saving' }
      publish()
      try {
        await scope.set('enabled', enabled)
        await scope.set('autoFold', autoFold)
        snapshot = { ...snapshot, enabled, autoFold, status: 'saved' }
        baseline = { enabled, autoFold }
        syncDirty()
        publish()
      } catch {
        snapshot = { ...snapshot, status: 'error' }
        publish()
      }
    },
    resetEnabled: () => {
      snapshot = { ...snapshot, enabled: true, status: '' }
      syncDirty()
      publish()
    },
    resetAutoFold: () => {
      snapshot = { ...snapshot, autoFold: true, status: '' }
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
