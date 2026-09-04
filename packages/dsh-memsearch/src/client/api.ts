import type { Candidate } from './types.js'

export interface DirListing {
  path: string
  rel: string
  dirs: string[]
  files: string[]
}

export interface LlmProviderEntry {
  id: string
  name: string
  models: { id: string; name: string }[]
}

/** 模型元数据声明的推理档位（reasoning.efforts 面；空 efforts = 无档位能力）。 */
export interface LlmReasoningInfo {
  efforts: { id: string; name: string; description?: string }[]
  /** adapter 配置的默认档位（用户配置的思考级别）；缺失 = 无，走 provider 默认。 */
  defaultEffort?: string
}

export interface MemsearchApi {
  listCandidates(sessionId: string, dir?: string): Promise<Candidate[]>
  review(sessionId: string, name: string): Promise<{ ok: boolean; error?: string }>
  install(
    sessionId: string,
    name: string,
  ): Promise<{ ok: boolean; target?: string; error?: string }>
  listDir(sessionId: string, path: string, dir?: string): Promise<DirListing>
  readFile(sessionId: string, path: string, dir?: string): Promise<{ content: string; ext: string }>
  env(sessionId: string): Promise<{
    cliOk: boolean
    dir: string
    projects: string[]
    globalDirs: { name: string; dir: string }[]
  }>
  /** 枚举 DSH 设置中心已配置的 LLM provider + 模型（摘要后端下拉用）。 */
  listModels(): Promise<LlmProviderEntry[]>
  /** 解析所选模型声明的推理档位（思考档位下拉用）；null = 无声明/查询失败。 */
  modelInfo(provider: string, model: string): Promise<LlmReasoningInfo | null>
}

type FetchLike = (input: string, init?: RequestInit) => Promise<Response>

/** 把可选 dir（项目根）拼进 query；为空时不追加。 */
function withDir(url: string, dir: string | undefined): string {
  return dir ? url + (url.includes('?') ? '&' : '?') + 'dir=' + encodeURIComponent(dir) : url
}

async function json<T>(fetch: FetchLike, url: string, init?: RequestInit): Promise<T> {
  const res = await fetch(url, init)
  const data = (await res.json().catch(() => ({}))) as Record<string, unknown>
  if (!res.ok) throw new Error(typeof data.error === 'string' ? data.error : `HTTP ${res.status}`)
  return data as T
}

export function createMemsearchApi(fetchImpl: FetchLike = fetch.bind(globalThis)): MemsearchApi {
  return {
    async listCandidates(sessionId, dir) {
      const data = await json<{ candidates: Candidate[] }>(
        fetchImpl,
        withDir(`/memsearch-dsh/skill-candidates?sessionId=${encodeURIComponent(sessionId)}`, dir),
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
    async listDir(sessionId, path, dir) {
      return await json<DirListing>(
        fetchImpl,
        withDir(
          `/memsearch-dsh/list-memsearch?sessionId=${encodeURIComponent(sessionId)}&path=${encodeURIComponent(path)}`,
          dir,
        ),
      )
    },
    async readFile(sessionId, path, dir) {
      const data = await json<{ content: string; ext: string }>(
        fetchImpl,
        withDir(
          `/memsearch-dsh/read-file?sessionId=${encodeURIComponent(sessionId)}&path=${encodeURIComponent(path)}`,
          dir,
        ),
      )
      return { content: data.content, ext: data.ext }
    },
    async env(sessionId) {
      return await json<{
        cliOk: boolean
        dir: string
        projects: string[]
        globalDirs: { name: string; dir: string }[]
      }>(fetchImpl, `/memsearch-dsh/env?sessionId=${encodeURIComponent(sessionId)}`)
    },
    async listModels() {
      const data = await json<{ providers?: LlmProviderEntry[] }>(
        fetchImpl,
        '/memsearch-dsh/models',
      )
      return Array.isArray(data.providers) ? data.providers : []
    },
    async modelInfo(provider, model) {
      const data = await json<{ reasoning?: LlmReasoningInfo | null }>(
        fetchImpl,
        '/memsearch-dsh/model-info?provider=' +
          encodeURIComponent(provider) +
          '&model=' +
          encodeURIComponent(model),
      )
      return data.reasoning ?? null
    },
  }
}
