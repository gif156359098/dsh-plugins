import type { IncomingMessage, ServerResponse } from 'node:http'

const MAX_BODY_BYTES = 1 << 16

function readBody(req: IncomingMessage, maxBytes = MAX_BODY_BYTES): Promise<string> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = []
    let size = 0
    req.on('data', (chunk: Buffer) => {
      size += chunk.length
      if (size > maxBytes) {
        req.destroy()
        reject(new Error('body too large'))
        return
      }
      chunks.push(chunk)
    })
    req.on('end', () => resolve(Buffer.concat(chunks).toString('utf8')))
    req.on('error', reject)
  })
}

function sendJson(res: ServerResponse, body: unknown, status = 200): void {
  res.writeHead(status, { 'content-type': 'application/json; charset=utf-8' })
  res.end(JSON.stringify(body))
}

function sendError(res: ServerResponse, code: string, message: string, status = 200): void {
  sendJson(res, { ok: false, error: { code, message } }, status)
}

function asRecord(value: unknown): Record<string, unknown> {
  return value !== null && typeof value === 'object' ? (value as Record<string, unknown>) : {}
}

export type EffectScope = (callback: () => () => void, label?: string) => unknown

export interface RouteWebServer {
  register(route: {
    kind: 'exact'
    path: string
    handler: (req: IncomingMessage, res: ServerResponse) => void
  }): () => void
}

export interface SubagentModelsRoutes {
  /** 读取某会话：本会话当前 route、全局配置、自动开关。 */
  describe(sessionId: string | undefined): unknown
  /** 将某会话同步为全局最新；返回 { ok, value | error }。 */
  apply(sessionId: string | undefined): Promise<unknown>
}

function routeSession(routes: SubagentModelsRoutes) {
  return (req: IncomingMessage, res: ServerResponse): void => {
    if (req.method !== 'GET') {
      sendError(res, 'method-not-allowed', 'method not allowed', 405)
      return
    }
    const url = new URL(req.url ?? '/', 'http://localhost')
    const sessionId = url.searchParams.get('sessionId') ?? undefined
    try {
      sendJson(res, { ok: true, value: routes.describe(sessionId) })
    } catch (err) {
      sendError(res, 'internal', err instanceof Error ? err.message : String(err))
    }
  }
}

function routeApply(routes: SubagentModelsRoutes) {
  return async (req: IncomingMessage, res: ServerResponse): Promise<void> => {
    if (req.method !== 'POST') {
      sendError(res, 'method-not-allowed', 'method not allowed', 405)
      return
    }
    let body: unknown = {}
    try {
      const text = await readBody(req)
      if (text.length > 0) body = JSON.parse(text)
    } catch {
      sendError(res, 'bad-request', 'invalid JSON body')
      return
    }
    const sessionId = asRecord(body).sessionId
    if (typeof sessionId !== 'string' || sessionId.length === 0) {
      sendError(res, 'bad-request', 'sessionId is required')
      return
    }
    try {
      const value = await routes.apply(sessionId)
      const v = asRecord(value)
      if (v.ok === false) sendJson(res, value)
      else sendJson(res, { ok: true, value })
    } catch (err) {
      sendError(res, 'internal', err instanceof Error ? err.message : String(err))
    }
  }
}

/** 挂两条路由：包进 effect scope，fiber 卸载自动注销（避免 duplicate exact route）。 */
export function registerSubagentModelsRoutes(
  effect: EffectScope,
  webServer: RouteWebServer,
  routes: SubagentModelsRoutes,
): void {
  const mount = (p: string, handler: (req: IncomingMessage, res: ServerResponse) => void) => {
    effect(
      () => webServer.register({ kind: 'exact', path: p, handler }),
      'dsh-subagent-models: ' + p,
    )
  }
  mount('/subagent-models/session', routeSession(routes))
  mount('/subagent-models/apply', routeApply(routes))
}
