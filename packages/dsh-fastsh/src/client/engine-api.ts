import type { EngineStatus } from '../engine/manager.js'

export interface EngineApiError {
  code: string
  message: string
}

export type EngineApiResult<T> = { ok: true; data: T } | { ok: false; error: EngineApiError }

export interface EngineApi {
  status(): Promise<EngineApiResult<EngineStatus>>
  checkUpdate(): Promise<EngineApiResult<EngineStatus>>
  upgrade(version: string): Promise<EngineApiResult<EngineStatus>>
  use(target: string): Promise<EngineApiResult<EngineStatus>>
}

function normalizeError(status: number, payload: unknown): EngineApiError {
  if (payload !== null && typeof payload === 'object') {
    const error = (payload as { error?: unknown }).error
    if (error !== null && typeof error === 'object') {
      const code = (error as { code?: unknown }).code
      const message = (error as { message?: unknown }).message
      return {
        code: typeof code === 'string' ? code : `E_HTTP_${status}`,
        message: typeof message === 'string' ? message : `HTTP ${status}`,
      }
    }
  }
  return { code: `E_HTTP_${status}`, message: `HTTP ${status}` }
}

async function request<T>(path: string, init?: RequestInit): Promise<EngineApiResult<T>> {
  try {
    const response = await fetch(path, { cache: 'no-store', ...init })
    let payload: unknown
    try {
      payload = await response.json()
    } catch {
      return {
        ok: false,
        error: { code: `E_HTTP_${response.status}`, message: `HTTP ${response.status}` },
      }
    }
    if (
      payload !== null &&
      typeof payload === 'object' &&
      (payload as { ok?: unknown }).ok === true
    ) {
      return { ok: true, data: (payload as { data: T }).data }
    }
    return { ok: false, error: normalizeError(response.status, payload) }
  } catch (error) {
    return {
      ok: false,
      error: { code: 'E_NETWORK', message: error instanceof Error ? error.message : String(error) },
    }
  }
}

function postJson<T>(path: string, body: unknown): Promise<EngineApiResult<T>> {
  return request<T>(path, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
  })
}

export const engineApi: EngineApi = {
  status: () => request('/api/dsh-fastsh/version'),
  checkUpdate: () => postJson('/api/dsh-fastsh/check-update', {}),
  upgrade: (version) => postJson('/api/dsh-fastsh/upgrade', { version }),
  use: (target) => postJson('/api/dsh-fastsh/use', { target }),
}
