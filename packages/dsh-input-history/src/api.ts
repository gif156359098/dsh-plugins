/**
 * /api/dsh-input-history 查询路由（connection.fetch.register，官方认证生效）。
 *
 * 契约：
 * - GET `/api/dsh-input-history?sessionId=<id>&limit=<n>`
 * - 响应 200：`{ entries: [{seq,time,turn,text}...]（旧→新，最多 limit 条）,
 *   total, hasMore: false }`（有限容量语义：翻到最旧即止，无分页）；
 * - 400：缺 sessionId / limit 非法；404：会话不存在；500：内部异常（外壳）。
 */

import type { InputEntry } from './input-index.js'

export interface HistoryPageResponse {
  entries: readonly InputEntry[]
  total: number
  hasMore: false
}

export interface HistoryHandlerDeps {
  /** 解析会话 id 为输入条目（旧→新；未建索引时内部完成 cold 构建）。 */
  entriesOf(id: string): readonly InputEntry[] | undefined
  /** limit 上限（服务器侧 clamp；默认 256）。可为 thunk（设置变化即时生效）。 */
  maxEntries?: number | (() => number)
}

const DEFAULT_MAX = 256
const ABSOLUTE_MAX = 1024

/** 校验并解析 limit 参数；非法返回 undefined。 */
export function parseLimit(raw: string | null, fallback: number): number | undefined {
  if (raw === null || raw.trim() === '') return fallback
  if (!/^\d{1,4}$/.test(raw.trim())) return undefined
  const n = Number(raw.trim())
  if (!Number.isInteger(n) || n < 1) return undefined
  return n
}

/** 构造路由 handler（log-export 同款 fetch route 形态）。 */
export function createHistoryHandler(deps: HistoryHandlerDeps) {
  const maxOf = () => {
    const m = typeof deps.maxEntries === 'function' ? deps.maxEntries() : deps.maxEntries
    return m ?? DEFAULT_MAX
  }
  return async (request: Request): Promise<Response> => {
    const url = new URL(request.url)
    const sessionId = url.searchParams.get('sessionId')
    if (sessionId === null || sessionId === '') {
      return new Response('missing sessionId query parameter', { status: 400 })
    }
    const maxEntries = maxOf()
    const limit = parseLimit(url.searchParams.get('limit'), maxEntries)
    if (limit === undefined) {
      return new Response('invalid limit query parameter', { status: 400 })
    }
    const clamped = Math.min(limit, Math.min(ABSOLUTE_MAX, maxEntries))
    try {
      const entries = deps.entriesOf(sessionId)
      if (entries === undefined) {
        return new Response('session not found', { status: 404 })
      }
      const page = entries.length > clamped ? entries.slice(-clamped) : entries
      const body: HistoryPageResponse = {
        entries: page.map((e) => ({ ...e })),
        total: entries.length,
        hasMore: false,
      }
      return new Response(JSON.stringify(body), {
        status: 200,
        headers: { 'content-type': 'application/json' },
      })
    } catch {
      return new Response('internal error', { status: 500 })
    }
  }
}
