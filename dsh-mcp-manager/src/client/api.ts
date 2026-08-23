import type { McpServerEntry } from '../model.js'
import type { ServerStatus } from '../status-tracker.js'

export type ApiResult<T> =
  { ok: true; value: T } | { ok: false; error: { code: string; message: string } }

export interface ListPayload {
  managed: McpServerEntry[]
  external: McpServerEntry[]
  statuses: Record<string, ServerStatus>
  fileOk: boolean
  fileError?: string
}

export interface McpApi {
  list(): Promise<ApiResult<ListPayload>>
  save(entry: McpServerEntry): Promise<ApiResult<Record<string, never>>>
  remove(id: string): Promise<ApiResult<Record<string, never>>>
  /** 接管外部条目：复制进托管区块并用 disabled 标记压制原条目 */
  adopt(id: string): Promise<ApiResult<Record<string, never>>>
  test(entry: McpServerEntry): Promise<ApiResult<{ ok: boolean; tools?: string[]; error?: string }>>
}

type FetchLike = (input: string, init?: RequestInit) => Promise<Response>

async function call<T>(fetch: FetchLike, path: string, init?: RequestInit): Promise<ApiResult<T>> {
  try {
    const res = await fetch(path, init)
    if (!res.ok) {
      return { ok: false, error: { code: 'transport', message: `HTTP ${res.status}` } }
    }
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

export function createMcpApi(fetchImpl: FetchLike = (input, init) => fetch(input, init)): McpApi {
  return {
    list: () => call(fetchImpl, '/mcp-manager/list', { method: 'GET' }),
    save: (entry) => call(fetchImpl, '/mcp-manager/entry', json(entry, 'PUT')),
    remove: (id) =>
      call(fetchImpl, `/mcp-manager/entry?id=${encodeURIComponent(id)}`, { method: 'DELETE' }),
    adopt: (id) => call(fetchImpl, '/mcp-manager/adopt', json({ id }, 'POST')),
    test: (entry) => call(fetchImpl, '/mcp-manager/test', json(entry, 'POST')),
  }
}
