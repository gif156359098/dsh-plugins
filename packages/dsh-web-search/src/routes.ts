import type { IncomingMessage, ServerResponse } from 'node:http'
import type { WebSearchRouter } from './router.js'

export type EffectScope = (callback: () => () => void, label?: string) => unknown

export interface RouteWebServer {
  register(route: {
    kind: 'exact'
    path: string
    handler: (req: IncomingMessage, res: ServerResponse) => void
  }): () => void
}

function sendJson(res: ServerResponse, body: unknown, status = 200): void {
  res.writeHead(status, { 'content-type': 'application/json; charset=utf-8' })
  res.end(JSON.stringify(body))
}

function sendError(res: ServerResponse, code: string, message: string, status = 200): void {
  sendJson(res, { ok: false, error: { code, message } }, status)
}

export function registerWebSearchRoutes(
  effect: EffectScope,
  webServer: RouteWebServer,
  router: WebSearchRouter,
): void {
  const mount = (p: string, handler: (req: IncomingMessage, res: ServerResponse) => void) => {
    effect(() => webServer.register({ kind: 'exact', path: p, handler }), `dsh-web-search: ${p}`)
  }
  mount('/web-search/status', (req, res) => {
    if (req.method !== 'GET') {
      sendError(res, 'method-not-allowed', 'method not allowed', 405)
      return
    }
    try {
      sendJson(res, { ok: true, value: router.status() })
    } catch (err) {
      sendError(res, 'internal', err instanceof Error ? err.message : String(err))
    }
  })
  mount('/web-search/refresh', (req, res) => {
    if (req.method !== 'POST') {
      sendError(res, 'method-not-allowed', 'method not allowed', 405)
      return
    }
    void router
      .refreshUsage()
      .then((value) => sendJson(res, { ok: true, value }))
      .catch((err: unknown) =>
        sendError(res, 'internal', err instanceof Error ? err.message : String(err)),
      )
  })
}
