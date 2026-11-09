import type { IncomingMessage, ServerResponse } from 'node:http'
import {
  candidatesOf,
  normalizeMining,
  normalizePhrases,
  type MiningLimits,
  type QuickPhrasesData,
} from './data.js'

const MAX_BODY_BYTES = 1 << 20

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

async function parseBody(req: IncomingMessage, res: ServerResponse): Promise<unknown> {
  try {
    const text = await readBody(req)
    if (text.length === 0) return {}
    try {
      return JSON.parse(text)
    } catch {
      sendError(res, 'bad-request', 'invalid JSON body')
      return undefined
    }
  } catch {
    sendError(res, 'bad-request', 'invalid request body')
    return undefined
  }
}

function asRecord(value: unknown): Record<string, unknown> {
  return typeof value === 'object' && value !== null ? (value as Record<string, unknown>) : {}
}

export interface QuickPhrasesRoutes {
  current(): QuickPhrasesData
  limits(): MiningLimits
  /** 应用一次 patch 并落盘；patch 不合法返回 undefined。 */
  update(patch: unknown): Promise<QuickPhrasesData | undefined>
}

/** 对外载荷：短语、提炼数据与按当前设置计算出的候选。 */
export function payloadOf(data: QuickPhrasesData, limits: MiningLimits): unknown {
  return {
    phrases: data.phrases,
    mining: data.mining,
    candidates: candidatesOf(data, limits),
  }
}

export function routeConfig(routes: QuickPhrasesRoutes) {
  return async (req: IncomingMessage, res: ServerResponse): Promise<void> => {
    if (req.method === 'GET') {
      const data = routes.current()
      sendJson(res, { ok: true, value: payloadOf(data, routes.limits()) })
      return
    }
    if (req.method !== 'PUT' && req.method !== 'POST') {
      sendError(res, 'method-not-allowed', 'method not allowed', 405)
      return
    }
    const body = await parseBody(req, res)
    if (body === undefined) return
    const next = await routes.update(body)
    if (next === undefined) {
      sendError(res, 'bad-request', 'invalid quick-phrases payload')
      return
    }
    sendJson(res, { ok: true, value: payloadOf(next, routes.limits()) })
  }
}

/** POST /quick-phrases/mine：强制重算候选（当前实现为无状态计算，写回后立即返回）。 */
export function routeMine(routes: QuickPhrasesRoutes) {
  return async (req: IncomingMessage, res: ServerResponse): Promise<void> => {
    if (req.method !== 'POST') {
      sendError(res, 'method-not-allowed', 'method not allowed', 405)
      return
    }
    const body = await parseBody(req, res)
    if (body === undefined) return
    const data = routes.current()
    sendJson(res, { ok: true, value: payloadOf(data, routes.limits()) })
  }
}

export type EffectScope = (callback: () => () => void, label?: string) => unknown

export interface RouteWebServer {
  register(route: {
    kind: 'exact'
    path: string
    handler: (req: IncomingMessage, res: ServerResponse) => void
  }): () => void
}

/**
 * 把两条路由挂到 webServer，并把注册包进 effect scope：fiber 卸载时自动注销，
 * 避免热重载后同路径撞 duplicate exact route。
 */
export function registerQuickPhrasesRoutes(
  effect: EffectScope,
  webServer: RouteWebServer,
  routes: QuickPhrasesRoutes,
): void {
  const mount = (path: string, handler: (req: IncomingMessage, res: ServerResponse) => void) => {
    effect(() => webServer.register({ kind: 'exact', path, handler }), `dsh-quick-phrases: ${path}`)
  }
  mount('/quick-phrases/config', routeConfig(routes))
  mount('/quick-phrases/mine', routeMine(routes))
}

/** 把客户端 patch 合并进当前数据；p: {phrases?} / {mining?}，未识别字段即拒绝。 */
export function applyPatch(
  current: QuickPhrasesData,
  patch: unknown,
): QuickPhrasesData | undefined {
  const p = asRecord(patch)
  const next: QuickPhrasesData = { version: 1, phrases: current.phrases, mining: current.mining }
  let touched = false
  if ('phrases' in p) {
    if (!Array.isArray(p.phrases)) return undefined
    next.phrases = normalizePhrases(p.phrases)
    touched = true
  }
  if ('mining' in p) {
    if (typeof p.mining !== 'object' || p.mining === null) return undefined
    next.mining = normalizeMining(p.mining)
    touched = true
  }
  return touched ? next : undefined
}
