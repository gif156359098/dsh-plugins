import type { Candidate } from './types.js'

export interface DirListing {
  path: string
  rel: string
  dirs: string[]
  files: string[]
}

export interface MemsearchApi {
  listCandidates(sessionId: string): Promise<Candidate[]>
  review(sessionId: string, name: string): Promise<{ ok: boolean; error?: string }>
  install(
    sessionId: string,
    name: string,
  ): Promise<{ ok: boolean; target?: string; error?: string }>
  openDir(
    sessionId: string,
    scope: 'memsearch' | 'candidates',
  ): Promise<{ ok: boolean; path?: string; error?: string }>
  listDir(sessionId: string, path: string): Promise<DirListing>
  readFile(sessionId: string, path: string): Promise<{ content: string; ext: string }>
  env(sessionId: string): Promise<{ cliOk: boolean; dir: string }>
}

type FetchLike = (input: string, init?: RequestInit) => Promise<Response>

async function json<T>(fetch: FetchLike, url: string, init?: RequestInit): Promise<T> {
  const res = await fetch(url, init)
  const data = (await res.json().catch(() => ({}))) as Record<string, unknown>
  if (!res.ok) throw new Error(typeof data.error === 'string' ? data.error : `HTTP ${res.status}`)
  return data as T
}

export function createMemsearchApi(fetchImpl: FetchLike = fetch.bind(globalThis)): MemsearchApi {
  // eslint-disable-next-line @typescript-eslint/no-unused-vars -- 预留的 URL 构造 helper（后续 GET 类方法使用，简报代码原样保留）
  const q = (sessionId: string, extra?: Record<string, string>): string => {
    const params = new URLSearchParams({ sessionId, ...extra })
    return `/memsearch-dsh/${params.toString()}`
  }
  return {
    async listCandidates(sessionId) {
      const data = await json<{ candidates: Candidate[] }>(
        fetchImpl,
        `/memsearch-dsh/skill-candidates?sessionId=${encodeURIComponent(sessionId)}`,
      )
      return Array.isArray(data.candidates) ? data.candidates : []
    },
    async review(sessionId, name) {
      const data = await json<{ ok: boolean; error?: string }>(
        fetchImpl,
        '/memsearch-dsh/skill-review',
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ sessionId, name, action: 'review' }),
        },
      )
      return { ok: data.ok, error: data.error }
    },
    async install(sessionId, name) {
      const data = await json<{ ok: boolean; target?: string; error?: string }>(
        fetchImpl,
        '/memsearch-dsh/skill-review',
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ sessionId, name, action: 'install' }),
        },
      )
      return { ok: data.ok, target: data.target, error: data.error }
    },
    async openDir(sessionId, scope) {
      const data = await json<{ ok: boolean; path?: string; error?: string }>(
        fetchImpl,
        '/memsearch-dsh/open-memsearch',
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ sessionId, scope }),
        },
      )
      return { ok: data.ok, path: data.path, error: data.error }
    },
    async listDir(sessionId, path) {
      return await json<DirListing>(
        fetchImpl,
        `/memsearch-dsh/list-memsearch?sessionId=${encodeURIComponent(sessionId)}&path=${encodeURIComponent(path)}`,
      )
    },
    async readFile(sessionId, path) {
      const data = await json<{ content: string; ext: string }>(
        fetchImpl,
        `/memsearch-dsh/read-file?sessionId=${encodeURIComponent(sessionId)}&path=${encodeURIComponent(path)}`,
      )
      return { content: data.content, ext: data.ext }
    },
    async env(sessionId) {
      return await json<{ cliOk: boolean; dir: string }>(
        fetchImpl,
        `/memsearch-dsh/env?sessionId=${encodeURIComponent(sessionId)}`,
      )
    },
  }
}
