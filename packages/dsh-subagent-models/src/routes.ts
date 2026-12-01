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

/** 同步目标：全局列表 / 本会话快照 / 两者。 */
export type SyncTarget = 'global' | 'session' | 'both'

export interface SubagentModelsRoutes {
  /** 读取某会话的完整同步视图（会话快照 / 全局配置 / 模型目录 / 差异计数）。 */
  describe(sessionId: string | undefined): Promise<unknown> | unknown
  /** 执行一次同步；返回 { ok, value | error }。 */
  sync(input: { sessionId?: string; target: SyncTarget; mode?: 'add' | 'full' }): Promise<unknown>
  /** 只读诊断：设置服务是否可用、目标配置条目是否存在（不写任何东西）。 */
  diag(): unknown
}

function routeSession(routes: SubagentModelsRoutes) {
  return async (req: IncomingMessage, res: ServerResponse): Promise<void> => {
    if (req.method !== 'GET') {
      sendError(res, 'method-not-allowed', 'method not allowed', 405)
      return
    }
    const url = new URL(req.url ?? '/', 'http://localhost')
    const sessionId = url.searchParams.get('sessionId') ?? undefined
    try {
      const value = await routes.describe(sessionId)
      sendJson(res, { ok: true, value })
    } catch (err) {
      sendError(res, 'internal', err instanceof Error ? err.message : String(err))
    }
  }
}

function routeDiag(routes: SubagentModelsRoutes) {
  return async (req: IncomingMessage, res: ServerResponse): Promise<void> => {
    if (req.method !== 'GET') {
      sendError(res, 'method-not-allowed', 'method not allowed', 405)
      return
    }
    try {
      // diag 会真实读取模型目录（async）；不 await 会序列化成 {}
      const value = await routes.diag()
      sendJson(res, { ok: true, value })
    } catch (err) {
      sendError(res, 'internal', err instanceof Error ? err.message : String(err))
    }
  }
}

function routeSync(routes: SubagentModelsRoutes) {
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
    const input = asRecord(body)
    const sessionId = typeof input.sessionId === 'string' ? input.sessionId : undefined
    const rawTarget = input.target
    const target: SyncTarget =
      rawTarget === 'global' || rawTarget === 'session' || rawTarget === 'both' ? rawTarget : 'both'
    // 只同步全局时不需要会话（设置页的「启用并同步」按钮走这条）。
    if (target !== 'global' && (sessionId === undefined || sessionId.length === 0)) {
      sendError(res, 'bad-request', 'sessionId is required')
      return
    }
    const rawMode = input.mode
    const mode = rawMode === 'add' || rawMode === 'full' ? rawMode : undefined
    try {
      const value = await routes.sync({
        sessionId,
        target,
        ...(mode === undefined ? {} : { mode }),
      })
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
  mount('/subagent-models/session', (req, res) => {
    void routeSession(routes)(req, res)
  })
  mount('/subagent-models/diag', (req, res) => {
    void routeDiag(routes)(req, res)
  })
  mount('/subagent-models/sync', (req, res) => {
    void routeSync(routes)(req, res)
  })
}
