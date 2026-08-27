import { parseExclude } from './exclude.js'
import {
  FAST_REJECT_PRESET,
  normalizeFastReject,
  type CjkProseRule,
  type FastRejectConfig,
  type InvalidCharRule,
} from './fast-reject.js'

export interface FastRejectPatch {
  cjkProse?: Partial<CjkProseRule>
  invalidChar?: Partial<InvalidCharRule>
  indexFastMiss?: Partial<InvalidCharRule>
  segmentFastMiss?: Partial<InvalidCharRule>
  emptyQuery?: 'require-input' | 'show-all'
}

const sameFastReject = (a: FastRejectConfig, b: FastRejectConfig): boolean =>
  JSON.stringify(a) === JSON.stringify(b)

export type CardStatus = '' | 'saving' | 'saved' | 'error'

/**
 * Schema 默认排除清单（client 侧副本，与 src/search.ts 的 DEFAULT_EXCLUDE
 * 保持一致；reset 恢复默认时使用。改动需同步两处）。
 */
export const DEFAULT_EXCLUDE: readonly string[] = [
  'node_modules',
  '.git',
  'dist',
  'build',
  'out',
  '.venv',
  '__pycache__',
  'coverage',
  '.next',
  '.nuxt',
  '.cache',
  '.idea',
  '.vscode',
  'target',
  'bin',
  'obj',
  'vendor',
  '.DS_Store',
]

export interface CardModelSnapshot {
  ready: boolean
  writable: boolean
  enabled: boolean
  includeDirs: boolean
  excludeText: string
  enabledOverridden: boolean
  includeDirsOverridden: boolean
  excludeOverridden: boolean
  fastReject: FastRejectConfig
  fastRejectOverridden: boolean
  /** True when staged edits diverge from the committed settings. */
  dirty: boolean
  status: CardStatus
}

export interface CardModel {
  getSnapshot(): CardModelSnapshot
  subscribe(listener: () => void): () => void
  setEnabled(value: boolean): void
  setIncludeDirs(value: boolean): void
  setExcludeText(value: string): void
  setFastReject(patch: FastRejectPatch): void
  resetFastReject(): void
  save(): Promise<void>
  /** Stage defaults for both fields (enabled=true, includeDirs=true, exclude=默认清单). */
  reset(): void
  /** Stage the default for the enabled field only. */
  resetEnabled(): void
  /** Stage the default includeDirs field only. */
  resetIncludeDirs(): void
  /** Stage the default exclude list. */
  resetExclude(): void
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
  includeDirs: boolean
  excludeText: string
  fastReject: FastRejectConfig
}

/**
 * Staged form over the `at-file` settings scope. 闭包实现的 subscribe 无
 * this 绑定问题（旧版直接把未绑定的 scope.subscribe 传给
 * useSyncExternalStore，React 调用时抛 TypeError → slot ErrorBoundary 渲染
 * data-slot-error 空插槽——本实现不再有此问题）。Seeding 只在
 * loading/unavailable → ready 过渡时发生一次（回归测试覆盖）。
 */
export function createCardModel(scope: SettingsScopeLike): CardModel {
  const listeners = new Set<() => void>()
  let snapshot: CardModelSnapshot
  let baseline: Baseline
  let seeded = false
  let previousStatus = scope.getSnapshot().status

  const readBaseline = (s: { value?: unknown }): Baseline => {
    const value = (s.value ?? {}) as {
      enabled?: boolean
      includeDirs?: boolean
      exclude?: string[]
      fastReject?: unknown
    }
    return {
      enabled: value.enabled ?? true,
      includeDirs: value.includeDirs ?? true,
      excludeText: (value.exclude ?? []).join('\n'),
      fastReject: normalizeFastReject(value.fastReject),
    }
  }

  const read = (): CardModelSnapshot => {
    const s = scope.getSnapshot()
    const ready = s.status === 'ready'
    const value = (s.value ?? {}) as {
      enabled?: boolean
      includeDirs?: boolean
      exclude?: string[]
      fastReject?: unknown
    }
    const user = (s.user ?? {}) as Record<string, unknown>
    return {
      ready,
      writable: s.writable,
      enabled: value.enabled ?? true,
      includeDirs: value.includeDirs ?? true,
      excludeText: (value.exclude ?? []).join('\n'),
      fastReject: normalizeFastReject(value.fastReject),
      enabledOverridden: Object.hasOwn(user, 'enabled'),
      includeDirsOverridden: Object.hasOwn(user, 'includeDirs'),
      excludeOverridden: Object.hasOwn(user, 'exclude'),
      fastRejectOverridden: Object.hasOwn(user, 'fastReject'),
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
      dirty:
        snapshot.enabled !== baseline.enabled ||
        snapshot.includeDirs !== baseline.includeDirs ||
        snapshot.excludeText !== baseline.excludeText ||
        !sameFastReject(snapshot.fastReject, baseline.fastReject),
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
          includeDirsOverridden: Object.hasOwn(s.user ?? {}, 'includeDirs'),
          excludeOverridden: Object.hasOwn(s.user ?? {}, 'exclude'),
          fastRejectOverridden: Object.hasOwn(s.user ?? {}, 'fastReject'),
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
    setIncludeDirs: (value) => {
      snapshot = { ...snapshot, includeDirs: value, status: '' }
      syncDirty()
      publish()
    },
    setExcludeText: (value) => {
      snapshot = { ...snapshot, excludeText: value, status: '' }
      syncDirty()
      publish()
    },
    setFastReject: (patch) => {
      const cur = snapshot.fastReject
      snapshot = {
        ...snapshot,
        fastReject: {
          cjkProse: { ...cur.cjkProse, ...patch.cjkProse },
          invalidChar: { ...cur.invalidChar, ...patch.invalidChar },
          indexFastMiss: { ...cur.indexFastMiss, ...patch.indexFastMiss },
          segmentFastMiss: { ...cur.segmentFastMiss, ...patch.segmentFastMiss },
          emptyQuery: patch.emptyQuery ?? cur.emptyQuery,
        },
        status: '',
      }
      syncDirty()
      publish()
    },
    resetFastReject: () => {
      snapshot = { ...snapshot, fastReject: FAST_REJECT_PRESET, status: '' }
      syncDirty()
      publish()
    },
    save: async () => {
      if (snapshot.status === 'saving') return
      // Capture the full write set before the first await (inputs stay enabled
      // during 'saving'; lazy reads across awaits would mix generations).
      const enabled = snapshot.enabled
      const includeDirs = snapshot.includeDirs
      const exclude = parseExclude(snapshot.excludeText)
      const fastReject = snapshot.fastReject
      snapshot = { ...snapshot, status: 'saving' }
      publish()
      try {
        await scope.set('enabled', enabled)
        await scope.set('includeDirs', includeDirs)
        await scope.set('exclude', exclude)
        await scope.set('fastReject', fastReject)
        const excludeText = exclude.join('\n')
        snapshot = { ...snapshot, enabled, includeDirs, excludeText, fastReject, status: 'saved' }
        baseline = { enabled, includeDirs, excludeText, fastReject }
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
        includeDirs: true,
        excludeText: DEFAULT_EXCLUDE.join('\n'),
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
    resetIncludeDirs: () => {
      snapshot = { ...snapshot, includeDirs: true, status: '' }
      syncDirty()
      publish()
    },
    resetExclude: () => {
      snapshot = { ...snapshot, excludeText: DEFAULT_EXCLUDE.join('\n'), status: '' }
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
