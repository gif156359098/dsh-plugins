import { GIST_DESCRIPTION } from './model.js'

export interface GistSnapshot {
  files: Record<string, string>
  updatedAt: string
}

export interface GistHistoryEntry {
  version: string
  committedAt: string
}

export type GistFetch = (
  url: string,
  init: { method: string; headers: Record<string, string>; body?: string },
) => Promise<{ status: number; text: () => Promise<string> }>

const API = 'https://api.github.com'

interface GistFilePayload {
  filename?: string
  content?: string
  raw_url?: string
}

/**
 * 私有 Gist 存储层：按固定 description 识别/创建，全量文件更新，
 * commits 历史 + 按版本取内容。所有方法在 HTTP 非 2xx 时抛错（pull 404 除外）。
 */
export function createGistStore(opts: {
  getToken: () => { accessToken: string } | null
  fetchImpl: GistFetch
}) {
  const { getToken, fetchImpl } = opts

  async function api<T>(
    url: string,
    method: string,
    body?: unknown,
  ): Promise<{ status: number; data: T }> {
    const t = getToken()
    if (t === null) throw new Error('not logged in')
    const res = await fetchImpl(url, {
      method,
      headers: {
        authorization: `Bearer ${t.accessToken}`,
        accept: 'application/vnd.github+json',
        'content-type': 'application/json',
      },
      body: body === undefined ? undefined : JSON.stringify(body),
    })
    const text = await res.text()
    const data = (text === '' ? null : JSON.parse(text)) as T
    return { status: res.status, data }
  }

  function filesOf(
    data: Record<string, GistFilePayload | undefined> | undefined,
  ): Record<string, string> {
    const out: Record<string, string> = {}
    for (const [name, f] of Object.entries(data ?? {})) {
      if (f?.content !== undefined) out[name] = f.content
    }
    return out
  }

  return {
    /** 查找 description 匹配的 gist；无则创建（private）。 */
    async ensureGist(): Promise<{ gistId: string; created: boolean }> {
      const { status, data } = await api<{ id: string; description: string | null }[]>(
        `${API}/gists?per_page=100`,
        'GET',
      )
      if (status !== 200) throw new Error(`list gists failed: HTTP ${status}`)
      const found = data.find((g) => g.description === GIST_DESCRIPTION)
      if (found !== undefined) return { gistId: found.id, created: false }
      const created = await api<{ id: string }>(`${API}/gists`, 'POST', {
        description: GIST_DESCRIPTION,
        public: false,
        files: {},
      })
      if (created.status !== 201) throw new Error(`create gist failed: HTTP ${created.status}`)
      return { gistId: created.data.id, created: true }
    },

    /** 全量更新文件；deleteNames 中的文件在云端删除（files: { name: null }）。 */
    async push(
      gistId: string,
      files: Record<string, string>,
      deleteNames: string[],
    ): Promise<{ updatedAt: string }> {
      const payload: Record<string, { content: string } | null> = {}
      for (const [name, content] of Object.entries(files)) payload[name] = { content }
      for (const name of deleteNames) payload[name] = null
      const { status, data } = await api<{ updated_at: string }>(
        `${API}/gists/${gistId}`,
        'PATCH',
        { files: payload },
      )
      if (status !== 200) throw new Error(`update gist failed: HTTP ${status}`)
      return { updatedAt: data.updated_at }
    },

    /** 读取当前内容；gist 不存在 → null。 */
    async pull(gistId: string): Promise<GistSnapshot | null> {
      const { status, data } = await api<{
        updated_at: string
        files: Record<string, GistFilePayload>
      }>(`${API}/gists/${gistId}`, 'GET')
      if (status === 404) return null
      if (status !== 200) throw new Error(`read gist failed: HTTP ${status}`)
      return { files: filesOf(data.files), updatedAt: data.updated_at }
    },

    /** commits 历史（最新在前）。 */
    async listHistory(gistId: string): Promise<GistHistoryEntry[]> {
      const { status, data } = await api<{ version: string; committed_at: string }[]>(
        `${API}/gists/${gistId}/commits`,
        'GET',
      )
      if (status !== 200) throw new Error(`gist commits failed: HTTP ${status}`)
      return data.map((c) => ({ version: c.version, committedAt: c.committed_at }))
    },

    /** 取某历史版本的文件内容。 */
    async fetchVersion(gistId: string, version: string): Promise<Record<string, string>> {
      const { status, data } = await api<{ files: Record<string, GistFilePayload> }>(
        `${API}/gists/${gistId}/${version}`,
        'GET',
      )
      if (status !== 200) throw new Error(`gist version failed: HTTP ${status}`)
      return filesOf(data.files)
    },
  }
}
