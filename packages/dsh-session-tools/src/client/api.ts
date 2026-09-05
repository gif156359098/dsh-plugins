export interface SessionToolsApi {
  /** 调 host 路由生成标题；返回归一化标题文本。 */
  aiRename(sessionId: string): Promise<string>
}

type FetchLike = (input: string, init?: RequestInit) => Promise<Response>

async function json<T>(fetchImpl: FetchLike, url: string, init?: RequestInit): Promise<T> {
  const res = await fetchImpl(url, init)
  const data = (await res.json().catch(() => ({}))) as Record<string, unknown>
  if (!res.ok) {
    throw new Error(
      typeof data.message === 'string' ? (data.message as string) : 'HTTP ' + res.status,
    )
  }
  return data as T
}

export function createSessionToolsApi(
  fetchImpl: FetchLike = fetch.bind(globalThis),
): SessionToolsApi {
  return {
    async aiRename(sessionId) {
      const data = await json<{ title: string }>(fetchImpl, '/dsh-session-tools/ai-rename', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ sessionId }),
      })
      return data.title
    },
  }
}
