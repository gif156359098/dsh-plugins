import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs'
import { dirname } from 'node:path'
import type { QuotaPeriod, RemoteUsageSnapshot } from './types.js'

export interface QuotaState {
  period: QuotaPeriod
  periodKey: string
  used: number
  resetAt?: number
}

export interface HealthState {
  cooldownUntil?: number
  lastError?: string
  lastErrorCode?: string
  lastErrorAt?: number
  lastSuccessAt?: number
}

export interface BackendState {
  quota: QuotaState
  health: HealthState
  remote?: RemoteUsageSnapshot
}

interface PersistedState {
  version: 1
  backends: Record<string, BackendState>
}

export function periodInfo(
  period: QuotaPeriod,
  now: number,
): { periodKey: string; resetAt?: number } {
  if (period === 'day') {
    const d = new Date(now)
    const periodKey = d.toISOString().slice(0, 10)
    const resetAt = Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate() + 1)
    return { periodKey, resetAt }
  }
  if (period === 'month') {
    const d = new Date(now)
    const periodKey = d.toISOString().slice(0, 7)
    const resetAt = Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 1)
    return { periodKey, resetAt }
  }
  if (period === 'once') return { periodKey: 'once' }
  return { periodKey: 'none' }
}

export function freshBackendState(): BackendState {
  return { quota: { period: 'none', periodKey: 'none', used: 0 }, health: {} }
}

/** Bring a backend state in line with its current quota period (reset counters on rollover). */
export function ensureQuotaState(state: BackendState, period: QuotaPeriod, now: number): boolean {
  let changed = false
  const info = periodInfo(period, now)
  const quota = state.quota
  if (quota.period !== period || quota.periodKey !== info.periodKey) {
    state.quota = { period, periodKey: info.periodKey, used: 0, resetAt: info.resetAt }
    changed = true
  } else if (info.resetAt !== undefined && quota.resetAt !== info.resetAt) {
    state.quota.resetAt = info.resetAt
    changed = true
  }
  if (state.remote?.resetAt !== undefined && now >= state.remote.resetAt) {
    delete state.remote
    changed = true
  }
  return changed
}

function isBackendState(value: unknown): value is BackendState {
  if (value === null || typeof value !== 'object') return false
  const v = value as Record<string, unknown>
  const quota = v.quota
  return quota !== null && typeof quota === 'object'
}

/** Tiny JSON-file state store under $DSH_HOME/plugins/dsh-web-search/state.json. */
export class StateStore {
  private data: PersistedState = { version: 1, backends: {} }

  constructor(private readonly filePath?: string) {
    this.load()
  }

  private load(): void {
    if (this.filePath === undefined || !existsSync(this.filePath)) return
    try {
      const parsed: unknown = JSON.parse(readFileSync(this.filePath, 'utf8'))
      if (parsed === null || typeof parsed !== 'object') return
      const record = (parsed as { backends?: unknown }).backends
      if (record === null || typeof record !== 'object') return
      for (const [id, value] of Object.entries(record as Record<string, unknown>)) {
        if (!isBackendState(value)) continue
        const state = freshBackendState()
        const q = value.quota as Partial<QuotaState>
        state.quota = {
          period: (['none', 'day', 'month', 'once'] as string[]).includes(String(q.period))
            ? (q.period as QuotaPeriod)
            : 'none',
          periodKey: typeof q.periodKey === 'string' ? q.periodKey : 'none',
          used: typeof q.used === 'number' && Number.isFinite(q.used) && q.used >= 0 ? q.used : 0,
          resetAt: typeof q.resetAt === 'number' ? q.resetAt : undefined,
        }
        state.health =
          value.health !== null && typeof value.health === 'object' ? { ...value.health } : {}
        if (value.remote !== null && typeof value.remote === 'object')
          state.remote = { ...value.remote }
        this.data.backends[id] = state
      }
    } catch {
      // 损坏的状态文件：从空状态重新开始，不阻断插件
      this.data = { version: 1, backends: {} }
    }
  }

  private persist(): void {
    if (this.filePath === undefined) return
    try {
      mkdirSync(dirname(this.filePath), { recursive: true })
      const tmp = `${this.filePath}.tmp-${String(process.pid)}`
      writeFileSync(tmp, JSON.stringify(this.data, null, 2), 'utf8')
      renameSync(tmp, this.filePath)
    } catch {
      // 状态持久化失败不影响本次请求
    }
  }

  /** Return a detached snapshot, resetting the quota period when it rolled over. */
  snapshot(backendId: string, period: QuotaPeriod, now: number): BackendState {
    let state = this.data.backends[backendId]
    if (state === undefined) {
      state = freshBackendState()
      this.data.backends[backendId] = state
    }
    const changed = ensureQuotaState(state, period, now)
    if (changed) this.persist()
    return structuredClone(state)
  }

  /** Mutate one backend state in place and persist. */
  update(
    backendId: string,
    period: QuotaPeriod,
    now: number,
    fn: (state: BackendState) => void,
  ): BackendState {
    let state = this.data.backends[backendId]
    if (state === undefined) {
      state = freshBackendState()
      this.data.backends[backendId] = state
    }
    ensureQuotaState(state, period, now)
    fn(state)
    this.persist()
    return structuredClone(state)
  }

  /** Drop state for backends that no longer exist (optional housekeeping). */
  prune(validIds: ReadonlySet<string>): void {
    let changed = false
    for (const id of Object.keys(this.data.backends)) {
      if (!validIds.has(id)) {
        delete this.data.backends[id]
        changed = true
      }
    }
    if (changed) this.persist()
  }
}
