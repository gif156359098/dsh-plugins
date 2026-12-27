import type { IncomingMessage, ServerResponse } from 'node:http'
import type { Context } from '@deepseek-ai/cordis'
import { EngineError, engineErrorPayload } from '../engine/errors.js'
import type { EngineManager } from '../engine/manager.js'

export const ENGINE_ROUTES = {
  status: '/api/dsh-fastsh/version',
  checkUpdate: '/api/dsh-fastsh/check-update',
  upgrade: '/api/dsh-fastsh/upgrade',
  use: '/api/dsh-fastsh/use',
} as const

const MAX_BODY_BYTES = 64 * 1024

interface PeerLike {
  principal?: { kind?: string }
}
type RouteHandler = (
  req: IncomingMessage,
  res: ServerResponse,
  peer?: PeerLike,
) => void | Promise<void>

interface WebServerLike {
  register(route: {
    kind: 'exact'
    auth: 'required'
    path: string
    handler: RouteHandler
  }): (() => void) | void
}

interface InjectableWebCtx {
  webServer?: WebServerLike
  effect?: (fn: () => unknown, label?: string) => unknown
}

interface InjectableCtx {
  inject?: (names: readonly string[], callback: (ctx: InjectableWebCtx) => void) => void
  effect?: (fn: () => unknown, label?: string) => unknown
}

function sendJson(res: ServerResponse, status: number, payload: unknown): void {
  res.statusCode = status
  res.setHeader('content-type', 'application/json; charset=utf-8')
  res.setHeader('cache-control', 'no-store')
  res.end(JSON.stringify(payload))
}

function sendMethodNotAllowed(res: ServerResponse, allow: 'GET' | 'POST'): void {
  res.statusCode = 405
  res.setHeader('allow', allow)
  res.end()
}

function isOwner(peer: PeerLike | undefined): boolean {
  return peer?.principal?.kind === 'owner'
}

function requireJson(req: IncomingMessage, res: ServerResponse): boolean {
  const essence = String(req.headers['content-type']).split(';', 1)[0]?.trim().toLowerCase()
  if (essence !== 'application/json') {
    sendJson(res, 415, {
      ok: false,
      error: { code: 'E_INVALID_ARGS', message: 'content-type must be application/json' },
    })
    return false
  }
  return true
}

async function readBoundedBody(req: IncomingMessage): Promise<string | null> {
  const chunks: Buffer[] = []
  let size = 0
  for await (const chunk of req as AsyncIterable<Buffer | string>) {
    const buf = typeof chunk === 'string' ? Buffer.from(chunk) : chunk
    size += buf.byteLength
    if (size > MAX_BODY_BYTES) {
      req.resume()
      return null
    }
    chunks.push(buf)
  }
  return Buffer.concat(chunks, size).toString('utf8')
}

async function readJsonObject(
  req: IncomingMessage,
  res: ServerResponse,
): Promise<Record<string, unknown> | undefined> {
  if (!requireJson(req, res)) return undefined
  let text: string | null
  try {
    text = await readBoundedBody(req)
  } catch {
    sendJson(res, 400, {
      ok: false,
      error: { code: 'E_INVALID_ARGS', message: 'request body unreadable' },
    })
    return undefined
  }
  if (text === null) {
    sendJson(res, 413, {
      ok: false,
      error: { code: 'E_INVALID_ARGS', message: 'request body is too large' },
    })
    return undefined
  }
  if (text.trim() === '') return {}
  try {
    const parsed = JSON.parse(text) as unknown
    if (parsed === null || typeof parsed !== 'object' || Array.isArray(parsed))
      throw new Error('not an object')
    return parsed as Record<string, unknown>
  } catch {
    sendJson(res, 400, {
      ok: false,
      error: { code: 'E_INVALID_ARGS', message: 'request body must be a JSON object' },
    })
    return undefined
  }
}

function statusForError(error: unknown): number {
  if (!(error instanceof EngineError)) return 500
  switch (error.code) {
    case 'E_BUSY':
      return 409
    case 'E_INVALID_ARGS':
      return 400
    case 'E_NOT_INSTALLED':
      return 404
    case 'E_UNSUPPORTED_VERSION':
    case 'E_VERIFY_FAILED':
      return 422
    case 'E_NETWORK':
    case 'E_NO_RELEASE':
      return 502
    default:
      return 500
  }
}

function fail(res: ServerResponse, error: unknown): void {
  sendJson(res, statusForError(error), { ok: false, error: engineErrorPayload(error) })
}

/**
 * 注册 FastSH 引擎版本管理路由（owner-only）：
 * GET /version、POST /check-update、POST /upgrade {version}、POST /use {target}。
 * 通过 ctx.inject(['webServer']) 可选注入；webServer 缺失时静默跳过（工具仍可用）。
 * 路由注册挂在 fiber effect 上，插件卸载/热重载时注销。
 */
export function registerEngineRoutes(ctx: Context, engine: EngineManager): void {
  const raw = ctx as unknown as InjectableCtx
  if (typeof raw.inject !== 'function') return
  raw.inject(['webServer'], (webCtx) => {
    const server = webCtx.webServer
    if (server === undefined || typeof server.register !== 'function') return
    const effect =
      typeof webCtx.effect === 'function'
        ? webCtx.effect.bind(webCtx)
        : typeof raw.effect === 'function'
          ? raw.effect.bind(raw)
          : undefined
    const mount = (path: string, handler: RouteHandler): void => {
      const register = () => server.register({ kind: 'exact', auth: 'required', path, handler })
      if (effect !== undefined) effect(register, `dsh-fastsh: route ${path}`)
      else register()
    }
    mount(ENGINE_ROUTES.status, async (req, res, peer) => {
      if (!isOwner(peer)) {
        sendJson(res, 403, {
          ok: false,
          error: { code: 'E_FORBIDDEN', message: 'owner access required' },
        })
        return
      }
      if (req.method !== 'GET') {
        sendMethodNotAllowed(res, 'GET')
        return
      }
      try {
        sendJson(res, 200, { ok: true, data: await engine.status() })
      } catch (error) {
        fail(res, error)
      }
    })
    mount(ENGINE_ROUTES.checkUpdate, async (req, res, peer) => {
      if (!isOwner(peer)) {
        sendJson(res, 403, {
          ok: false,
          error: { code: 'E_FORBIDDEN', message: 'owner access required' },
        })
        return
      }
      if (req.method !== 'POST') {
        sendMethodNotAllowed(res, 'POST')
        return
      }
      if (!requireJson(req, res)) return
      try {
        const body = await readJsonObject(req, res)
        if (body === undefined) return
        sendJson(res, 200, { ok: true, data: await engine.checkUpdate({ force: true }) })
      } catch (error) {
        fail(res, error)
      }
    })
    mount(ENGINE_ROUTES.upgrade, async (req, res, peer) => {
      if (!isOwner(peer)) {
        sendJson(res, 403, {
          ok: false,
          error: { code: 'E_FORBIDDEN', message: 'owner access required' },
        })
        return
      }
      if (req.method !== 'POST') {
        sendMethodNotAllowed(res, 'POST')
        return
      }
      const body = await readJsonObject(req, res)
      if (body === undefined) return
      const version = body.version
      if (typeof version !== 'string' || !/^\d+\.\d+\.\d+$/.test(version)) {
        sendJson(res, 400, {
          ok: false,
          error: { code: 'E_INVALID_ARGS', message: 'body.version must be a semver string' },
        })
        return
      }
      try {
        sendJson(res, 200, { ok: true, data: await engine.upgrade(version) })
      } catch (error) {
        fail(res, error)
      }
    })
    mount(ENGINE_ROUTES.use, async (req, res, peer) => {
      if (!isOwner(peer)) {
        sendJson(res, 403, {
          ok: false,
          error: { code: 'E_FORBIDDEN', message: 'owner access required' },
        })
        return
      }
      if (req.method !== 'POST') {
        sendMethodNotAllowed(res, 'POST')
        return
      }
      const body = await readJsonObject(req, res)
      if (body === undefined) return
      const target = body.target
      if (typeof target !== 'string' || target.trim() === '') {
        sendJson(res, 400, {
          ok: false,
          error: { code: 'E_INVALID_ARGS', message: 'body.target must be a non-empty string' },
        })
        return
      }
      try {
        sendJson(res, 200, { ok: true, data: await engine.use(target.trim()) })
      } catch (error) {
        fail(res, error)
      }
    })
  })
}
