import type { IncomingMessage, ServerResponse } from 'node:http'
import type { QueryResult, Range } from './query'
import { normalizeConfig, type UsageStatsConfig } from './config-store'
import type { SyncPriceOutcome, SyncPriceRequest, SyncPriceRoutes } from './sync-prices'

/**
 * Official webserver route contract (dsh-host-webserver): exact routes are
 * matched before the /api prefix route and the SPA fallback, so the plugin's
 * own JSON endpoints are served without touching the installed CLI.
 */

/** 目录中的一个模型（显示名可选，缺失时 UI 回退到 id）。 */
export interface CatalogModel {
  id: string
  name?: string
}

/** 目录中的一个供应商（显示名可选，模型列表已按上限截断）。 */
export interface CatalogProvider {
  id: string
  name?: string
  models: CatalogModel[]
}

/** 供应商显示名与模型目录（llm service 缺席时为空目录）。 */
export interface Catalog {
  providers: CatalogProvider[]
}

export interface UsageRoutes {
  summary(range: Range): Promise<QueryResult>
  getConfig(): UsageStatsConfig
  setConfig(config: UsageStatsConfig): Promise<boolean>
  /** 供应商显示名与模型目录；llm service 缺席或异常时返回空目录（降级，不抛错）。 */
  catalog(): Promise<Catalog>
  /** AI 同步价格表（见 sync-prices.ts）；底层经由 SyncPriceRoutes 实现。 */
  syncPrices?: SyncPriceRoutes['syncPrices']
}

const MAX_BODY_BYTES = 1 << 20

function readBody(req: IncomingMessage, maxBytes = MAX_BODY_BYTES): Promise<string> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = []
    let size = 0
    const onData = (chunk: Buffer) => {
      size += chunk.length
      if (size > maxBytes) {
        req.destroy()
        reject(new Error('body too large'))
        return
      }
      chunks.push(chunk)
    }
    req.on('data', onData)
    req.on('end', () => resolve(Buffer.concat(chunks).toString('utf8')))
    req.on('error', (err) => reject(err))
  })
}

function sendJson(res: ServerResponse, body: unknown): void {
  res.writeHead(200, { 'content-type': 'application/json; charset=utf-8' })
  res.end(JSON.stringify(body))
}

function sendMethodNotAllowed(res: ServerResponse): void {
  res.writeHead(405, { 'content-type': 'application/json; charset=utf-8' })
  res.end(
    JSON.stringify({
      ok: false,
      error: { code: 'method-not-allowed', message: 'method not allowed' },
    }),
  )
}

function parseBody(req: IncomingMessage, res: ServerResponse): Promise<unknown> {
  return readBody(req).then(
    (text) => {
      if (text.length === 0) return {}
      try {
        return JSON.parse(text)
      } catch {
        sendJson(res, { ok: false, error: { code: 'bad-request', message: 'invalid JSON body' } })
        return undefined
      }
    },
    () => {
      sendJson(res, { ok: false, error: { code: 'bad-request', message: 'invalid JSON body' } })
      return undefined
    },
  )
}

export function routeSummary(routes: UsageRoutes) {
  return async (req: IncomingMessage, res: ServerResponse): Promise<void> => {
    if (req.method !== 'POST') return sendMethodNotAllowed(res)
    const body = await parseBody(req, res)
    if (body === undefined) return
    const range =
      (typeof body === 'object' && body !== null && (body as { range?: unknown }).range) ?? 'today'
    if (typeof range !== 'string' || !(['today', '7d', '30d', 'all'] as string[]).includes(range)) {
      sendJson(res, { ok: false, error: { code: 'bad-request', message: 'invalid range' } })
      return
    }
    try {
      const value = await routes.summary(range as Range)
      sendJson(res, { ok: true, value })
    } catch (err) {
      sendJson(res, {
        ok: false,
        error: { code: 'internal', message: err instanceof Error ? err.message : String(err) },
      })
    }
  }
}

export function routeSyncPrices(routes: UsageRoutes) {
  return async (req: IncomingMessage, res: ServerResponse): Promise<void> => {
    if (req.method !== 'POST') return sendMethodNotAllowed(res)
    const body = await parseBody(req, res)
    if (body === undefined) return
    const sync = routes.syncPrices
    if (sync === undefined) {
      sendJson(res, {
        ok: false,
        error: { code: 'internal', message: 'sync-prices service unavailable' },
      })
      return
    }
    const models =
      typeof body === 'object' &&
      body !== null &&
      Array.isArray((body as { models?: unknown }).models)
        ? ((body as { models: unknown[] }).models.filter(
            (m): m is string => typeof m === 'string',
          ) as string[])
        : undefined
    try {
      const outcome: SyncPriceOutcome = await sync({ models } as SyncPriceRequest)
      sendJson(res, outcome)
    } catch (err) {
      // 兜底：管线异常也必须回信封，避免客户端弹窗永久停在 loading
      sendJson(res, {
        ok: false,
        error: { code: 'internal', message: err instanceof Error ? err.message : String(err) },
      })
    }
  }
}

/** GET /usage-stats/catalog：只读目录，任何装配异常都回 internal 信封。 */
export function routeCatalog(routes: UsageRoutes) {
  return async (req: IncomingMessage, res: ServerResponse): Promise<void> => {
    if (req.method !== 'GET') return sendMethodNotAllowed(res)
    try {
      const value = await routes.catalog()
      sendJson(res, { ok: true, value })
    } catch (err) {
      sendJson(res, {
        ok: false,
        error: { code: 'internal', message: err instanceof Error ? err.message : String(err) },
      })
    }
  }
}

export function routeConfig(routes: UsageRoutes) {
  return async (req: IncomingMessage, res: ServerResponse): Promise<void> => {
    if (req.method === 'GET') {
      sendJson(res, { ok: true, value: routes.getConfig() })
      return
    }
    if (req.method !== 'PUT' && req.method !== 'POST') return sendMethodNotAllowed(res)
    const body = await parseBody(req, res)
    if (body === undefined) return
    const patch = (typeof body === 'object' && body !== null ? body : {}) as Record<string, unknown>
    const next = normalizeConfig({ ...routes.getConfig(), ...patch })
    try {
      const saved = await routes.setConfig(next)
      if (!saved) {
        sendJson(res, { ok: false, error: { code: 'internal', message: 'config write failed' } })
        return
      }
      sendJson(res, { ok: true, value: next })
    } catch (err) {
      sendJson(res, {
        ok: false,
        error: { code: 'internal', message: err instanceof Error ? err.message : String(err) },
      })
    }
  }
}

/** 扫描进度与降级状态（spec §11：降级必须可见，不能只 console.warn）。 */
export interface StatusPayload {
  available: boolean
  backend: string
  degraded: boolean
  progress: unknown
  failedSessions: number
  unknownGenerations: number
  badFrames: number
  suspectSessions: number
  /** 官方抽样校验未能进行时的说明（如官方包不可用）。缺席 = 校验正常跑过。 */
  verifyNote?: string
}

export interface UsageStatusDeps {
  status(): StatusPayload
}

/** GET /usage-stats/status：只读，任何异常都回 internal 信封。 */
export function routeStatus(deps: UsageStatusDeps) {
  return (req: IncomingMessage, res: ServerResponse): void => {
    if (req.method !== 'GET') return sendMethodNotAllowed(res)
    try {
      sendJson(res, { ok: true, value: deps.status() })
    } catch (err) {
      sendJson(res, {
        ok: false,
        error: { code: 'internal', message: err instanceof Error ? err.message : String(err) },
      })
    }
  }
}

/** 单会话明细：分页 + 单响应行数上限（spec §9：绝不把 raw stream 送到 HTTP）。 */
export interface SessionDetailPayload {
  id: string
  meta: unknown
  rows: unknown[]
  total: number
}

export interface SessionDetailDeps {
  detail(id: string, limit: number): Promise<SessionDetailPayload | null>
}

export const SESSION_DETAIL_MAX_ROWS = 2000

export function routeSessionDetail(deps: SessionDetailDeps) {
  return (req: IncomingMessage, res: ServerResponse): void => {
    if (req.method !== 'GET') return sendMethodNotAllowed(res)
    const url = new URL((req as { url?: string }).url ?? '/', 'http://localhost')
    const id = url.searchParams.get('id')
    if (id === null || id.length === 0) {
      res.writeHead(400, { 'content-type': 'application/json; charset=utf-8' })
      res.end(JSON.stringify({ ok: false, error: { code: 'bad-request', message: 'id required' } }))
      return
    }
    const rawLimit = Number(url.searchParams.get('limit') ?? String(SESSION_DETAIL_MAX_ROWS))
    const limit =
      Number.isFinite(rawLimit) && rawLimit > 0
        ? Math.min(Math.floor(rawLimit), SESSION_DETAIL_MAX_ROWS)
        : SESSION_DETAIL_MAX_ROWS
    void deps.detail(id, limit).then(
      (payload) => {
        sendJson(res, {
          ok: true,
          value: payload ?? { id, meta: null, rows: [], total: 0 },
        })
      },
      (err: unknown) => {
        sendJson(res, {
          ok: false,
          error: { code: 'internal', message: err instanceof Error ? err.message : String(err) },
        })
      },
    )
  }
}
