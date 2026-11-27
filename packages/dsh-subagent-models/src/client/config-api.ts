export interface AllowedModelRoute {
  provider: string
  model: string
}

export interface SessionDescribe {
  sessionId: string | null
  current: AllowedModelRoute[] | null
  global: { enabled: boolean; allowedModels: AllowedModelRoute[] }
  available: { provider: string; models: string[] }[]
  autoAlign: boolean
}

export interface ApplyResult {
  status: 'updated' | 'skipped' | 'failed'
  reason?: string
  current?: AllowedModelRoute[] | null
}

export type ApiResult<T> =
  { ok: true; value: T } | { ok: false; error: { code: string; message: string } }

async function call<T>(
  path: string,
  method: 'GET' | 'POST',
  body?: unknown,
): Promise<ApiResult<T>> {
  try {
    const res = await fetch(path, {
      method,
      headers: body === undefined ? undefined : { 'content-type': 'application/json' },
      body: body === undefined ? undefined : JSON.stringify(body),
    })
    if (!res.ok) return { ok: false, error: { code: 'transport', message: 'HTTP ' + res.status } }
    const parsed: unknown = await res.json()
    if (typeof parsed !== 'object' || parsed === null) {
      return { ok: false, error: { code: 'transport', message: 'bad response' } }
    }
    const b = parsed as { ok?: unknown; value?: T; error?: { code?: string; message?: string } }
    if (b.ok === true && b.value !== undefined) return { ok: true, value: b.value }
    return {
      ok: false,
      error: { code: b.error?.code ?? 'unknown', message: b.error?.message ?? 'unknown' },
    }
  } catch (err) {
    return {
      ok: false,
      error: { code: 'transport', message: err instanceof Error ? err.message : String(err) },
    }
  }
}

export function describeSession(sessionId: string): Promise<ApiResult<SessionDescribe>> {
  return call('/subagent-models/session?sessionId=' + encodeURIComponent(sessionId), 'GET')
}

export function applySession(sessionId: string): Promise<ApiResult<ApplyResult>> {
  return call('/subagent-models/apply', 'POST', { sessionId })
}
