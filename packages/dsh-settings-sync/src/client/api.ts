import type { SyncStatus } from '../sync-service.js'
import type { PluginConfig } from '../model.js'

export type ApiResult<T> =
  { ok: true; value: T } | { ok: false; error: { code: string; message: string } }

export interface LoginStart {
  userCode: string
  verificationUri: string
  expiresIn: number
}

export interface HistoryEntry {
  version: string
  committedAt: string
}

export interface RestoreResult {
  installed: { spec: string; ok: boolean; error?: string }[]
}

export interface SyncApi {
  status(): Promise<ApiResult<SyncStatus>>
  startLogin(): Promise<ApiResult<LoginStart>>
  loginStatus(): Promise<
    ApiResult<{ state: 'pending' | 'success' | 'failed'; error?: string; account?: string | null }>
  >
  logout(): Promise<ApiResult<Record<string, never>>>
  syncNow(): Promise<ApiResult<{ result: 'pushed' | 'pulled' | 'no-change' | 'conflict' }>>
  resolveConflict(choice: 'local' | 'remote'): Promise<
    ApiResult<{
      result: 'pushed' | 'pulled'
      installed?: { spec: string; ok: boolean; error?: string }[]
    }>
  >
  history(): Promise<ApiResult<HistoryEntry[]>>
  restore(version: string, passphrase?: string): Promise<ApiResult<RestoreResult>>
  getConfig(): Promise<ApiResult<PluginConfig>>
  setConfig(patch: Partial<PluginConfig>, oldPassphrase?: string): Promise<ApiResult<PluginConfig>>
}

export type FetchLike = (input: string, init?: RequestInit) => Promise<Response>

async function call<T>(fetch: FetchLike, path: string, init?: RequestInit): Promise<ApiResult<T>> {
  try {
    const res = await fetch(path, init)
    if (!res.ok) return { ok: false, error: { code: 'transport', message: `HTTP ${res.status}` } }
    const parsed: unknown = await res.json()
    if (
      typeof parsed !== 'object' ||
      parsed === null ||
      typeof (parsed as { ok?: unknown }).ok !== 'boolean'
    ) {
      return { ok: false, error: { code: 'transport', message: 'unexpected response' } }
    }
    const b = parsed as {
      ok: boolean
      value?: unknown
      error?: { code?: string; message?: string }
    }
    if (b.ok) {
      if (b.value === undefined)
        return { ok: false, error: { code: 'transport', message: 'missing value' } }
      return { ok: true, value: b.value as T }
    }
    return {
      ok: false,
      error: { code: b.error?.code ?? 'unknown', message: b.error?.message ?? 'unknown error' },
    }
  } catch (err) {
    return {
      ok: false,
      error: { code: 'transport', message: err instanceof Error ? err.message : String(err) },
    }
  }
}

const json = (body: unknown, method: 'PUT' | 'POST'): RequestInit => ({
  method,
  headers: { 'content-type': 'application/json' },
  body: JSON.stringify(body),
})

export function createSyncApi(fetchImpl: FetchLike = (input, init) => fetch(input, init)): SyncApi {
  return {
    status: () => call(fetchImpl, '/dsh-settings-sync/status', { method: 'GET' }),
    startLogin: () => call(fetchImpl, '/dsh-settings-sync/login', { method: 'POST' }),
    loginStatus: () => call(fetchImpl, '/dsh-settings-sync/login-status', { method: 'GET' }),
    logout: () => call(fetchImpl, '/dsh-settings-sync/logout', { method: 'POST' }),
    syncNow: () => call(fetchImpl, '/dsh-settings-sync/sync-now', { method: 'POST' }),
    resolveConflict: (choice) =>
      call(fetchImpl, '/dsh-settings-sync/conflicts/resolve', json({ choice }, 'POST')),
    history: () => call(fetchImpl, '/dsh-settings-sync/history', { method: 'GET' }),
    restore: (version, passphrase) =>
      call(fetchImpl, '/dsh-settings-sync/restore', json({ version, passphrase }, 'POST')),
    getConfig: () => call(fetchImpl, '/dsh-settings-sync/config', { method: 'GET' }),
    setConfig: (patch, oldPassphrase) => {
      const body: Record<string, unknown> = { ...patch }
      if (oldPassphrase !== undefined) body.oldPassphrase = oldPassphrase
      return call(fetchImpl, '/dsh-settings-sync/config', json(body, 'PUT'))
    },
  }
}
