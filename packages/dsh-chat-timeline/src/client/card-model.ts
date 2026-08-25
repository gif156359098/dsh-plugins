export type CardStatus = '' | 'saving' | 'saved' | 'error'

export interface TimelineCardModelSnapshot {
  ready: boolean
  writable: boolean
  enabled: boolean
  side: 'left' | 'right'
  enabledOverridden: boolean
  sideOverridden: boolean
  /** True when staged edits diverge from the committed settings. */
  dirty: boolean
  status: CardStatus
}

export interface TimelineCardModel {
  getSnapshot(): TimelineCardModelSnapshot
  subscribe(listener: () => void): () => void
  setEnabled(value: boolean): void
  setSide(value: 'left' | 'right'): void
  save(): Promise<void>
  /** Stage the default for the enabled field only. */
  resetEnabled(): void
  /** Stage the default for the side field only. */
  resetSide(): void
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
  side: 'left' | 'right'
}

/**
 * Staged form over the `chat-timeline` settings scope: edits stay local until
 * save, which writes both fields through scope.set; a rejected write keeps
 * the staged values and reports `error`. `dirty` compares staged values
 * against the committed baseline (裁剪自 dsh-turn-status 的 createCardModel)。
 */
export function createTimelineCardModel(scope: SettingsScopeLike): TimelineCardModel {
  const listeners = new Set<() => void>()
  let snapshot: TimelineCardModelSnapshot
  let baseline: Baseline
  let seeded = false
  let previousStatus = scope.getSnapshot().status

  const readBaseline = (s: { value?: unknown }): Baseline => {
    const value = (s.value ?? {}) as { enabled?: boolean; side?: unknown }
    return {
      enabled: value.enabled ?? true,
      side: value.side === 'left' ? 'left' : 'right',
    }
  }

  const read = (): TimelineCardModelSnapshot => {
    const s = scope.getSnapshot()
    const value = (s.value ?? {}) as { enabled?: boolean; side?: unknown }
    const user = (s.user ?? {}) as Record<string, unknown>
    return {
      ready: s.status === 'ready',
      writable: s.writable,
      enabled: value.enabled ?? true,
      side: value.side === 'left' ? 'left' : 'right',
      enabledOverridden: Object.hasOwn(user, 'enabled'),
      sideOverridden: Object.hasOwn(user, 'side'),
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
      dirty: snapshot.enabled !== baseline.enabled || snapshot.side !== baseline.side,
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
          sideOverridden: Object.hasOwn(s.user ?? {}, 'side'),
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
    setSide: (value) => {
      snapshot = { ...snapshot, side: value, status: '' }
      syncDirty()
      publish()
    },
    save: async () => {
      if (snapshot.status === 'saving') return
      const enabled = snapshot.enabled
      const side = snapshot.side
      snapshot = { ...snapshot, status: 'saving' }
      publish()
      try {
        await scope.set('enabled', enabled)
        await scope.set('side', side)
        snapshot = { ...snapshot, enabled, side, status: 'saved' }
        baseline = { enabled, side }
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
    resetSide: () => {
      snapshot = { ...snapshot, side: 'right', status: '' }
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
