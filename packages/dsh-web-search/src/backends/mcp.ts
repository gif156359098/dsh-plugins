import { BackendError } from './errors.js'
import { request, statusError } from './http.js'

export interface McpOptions {
  timeoutMs: number
  signal?: AbortSignal
}

interface JsonRpcMessage {
  jsonrpc?: string
  id?: number | string | null
  result?: Record<string, unknown>
  error?: { code?: number; message?: string }
}

interface SessionEntry {
  sessionId: string
  expiresAt: number
}

const SESSION_TTL_MS = 5 * 60 * 1000
const sessions = new Map<string, SessionEntry>()
let nextId = 1

/** Test hook: forget cached MCP sessions. */
export function clearMcpSessions(): void {
  sessions.clear()
}

function parseRpcMessages(contentType: string, text: string): JsonRpcMessage[] {
  if (text.trim() === '') return []
  if (contentType.includes('text/event-stream')) {
    const messages: JsonRpcMessage[] = []
    for (const block of text.split(/\r?\n\r?\n/)) {
      const data = block
        .split(/\r?\n/)
        .filter((line) => line.startsWith('data:'))
        .map((line) => line.slice(5).trimStart())
        .join('\n')
      if (data === '') continue
      try {
        const parsed: unknown = JSON.parse(data)
        if (parsed !== null && typeof parsed === 'object') messages.push(parsed as JsonRpcMessage)
      } catch {
        // 忽略无法解析的 SSE 事件
      }
    }
    return messages
  }
  try {
    const parsed: unknown = JSON.parse(text)
    return parsed !== null && typeof parsed === 'object' ? [parsed as JsonRpcMessage] : []
  } catch {
    return []
  }
}

function rpcError(message: string): BackendError {
  const lower = message.toLowerCase()
  if (/rate limit|too many|429|qps|rpm/.test(lower)) return new BackendError(message, 'rate_limit')
  if (/quota|credit|limit|exceeded|billing|balance/.test(lower))
    return new BackendError(message, 'quota')
  if (/unauthor|forbidden|api key|401|403/.test(lower)) return new BackendError(message, 'auth')
  return new BackendError(message, 'server')
}

async function postRpc(
  endpoint: string,
  payload: Record<string, unknown>,
  sessionId: string | undefined,
  options: McpOptions,
): Promise<{ sessionId?: string; message?: JsonRpcMessage }> {
  const headers: Record<string, string> = {
    'content-type': 'application/json',
    accept: 'application/json, text/event-stream',
  }
  if (sessionId !== undefined && sessionId !== '') headers['mcp-session-id'] = sessionId
  const res = await request(
    endpoint,
    { method: 'POST', headers, body: JSON.stringify(payload) },
    { timeoutMs: options.timeoutMs, signal: options.signal },
  )
  if (res.status >= 400) throw statusError(res, 'Exa MCP')
  const messages = parseRpcMessages(res.contentType, res.text)
  const wantedId = payload.id
  const message =
    wantedId === undefined
      ? messages.find((m) => m.result !== undefined || m.error !== undefined)
      : messages.find((m) => m.id === wantedId)
  if (message?.error !== undefined) {
    throw rpcError(message.error.message ?? `MCP error ${String(message.error.code ?? '')}`.trim())
  }
  return { sessionId: res.headers.get('mcp-session-id') ?? undefined, message }
}

async function initialize(endpoint: string, options: McpOptions): Promise<SessionEntry> {
  const id = nextId++
  const init = await postRpc(
    endpoint,
    {
      jsonrpc: '2.0',
      id,
      method: 'initialize',
      params: {
        protocolVersion: '2025-03-26',
        capabilities: {},
        clientInfo: { name: 'dsh-web-search', version: '0.1.0' },
      },
    },
    undefined,
    options,
  )
  const sessionId = init.sessionId ?? ''
  await postRpc(
    endpoint,
    { jsonrpc: '2.0', method: 'notifications/initialized' },
    sessionId === '' ? undefined : sessionId,
    options,
  )
  const entry: SessionEntry = { sessionId, expiresAt: Date.now() + SESSION_TTL_MS }
  sessions.set(endpoint, entry)
  return entry
}

function textBlocks(result: Record<string, unknown> | undefined): string {
  if (result === undefined) return ''
  const content = Array.isArray(result.content) ? result.content : []
  const parts: string[] = []
  for (const block of content) {
    if (block === null || typeof block !== 'object') continue
    const b = block as { type?: unknown; text?: unknown }
    if (b.type === 'text' && typeof b.text === 'string') parts.push(b.text)
  }
  return parts.join('\n')
}

/** Call one tool over MCP Streamable HTTP (JSON or SSE response), reusing a short-lived session. */
export async function callMcpTool(
  endpoint: string,
  toolName: string,
  args: Record<string, unknown>,
  options: McpOptions,
): Promise<string> {
  const attempt = async (session: SessionEntry | undefined): Promise<string> => {
    const id = nextId++
    const response = await postRpc(
      endpoint,
      { jsonrpc: '2.0', id, method: 'tools/call', params: { name: toolName, arguments: args } },
      session !== undefined && session.sessionId !== '' ? session.sessionId : undefined,
      options,
    )
    const result = response.message?.result
    const text = textBlocks(result)
    if (result?.isError === true) {
      throw rpcError(text.trim() === '' ? `${toolName} failed` : text.trim())
    }
    return text
  }

  let entry = sessions.get(endpoint)
  if (entry !== undefined && entry.expiresAt <= Date.now()) {
    sessions.delete(endpoint)
    entry = undefined
  }
  if (entry === undefined) entry = await initialize(endpoint, options)
  try {
    return await attempt(entry)
  } catch (error) {
    // 会话过期（404/400 session not found）：重新握手后重试一次
    const retryable =
      error instanceof BackendError &&
      (error.status === 404 || (error.status === 400 && /session/i.test(error.message)))
    if (!retryable) throw error
    sessions.delete(endpoint)
    const fresh = await initialize(endpoint, options)
    return attempt(fresh)
  }
}
