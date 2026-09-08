import type { IncomingMessage, ServerResponse } from 'node:http'
import type { DesktopConfig } from './config-store'
import { normalizeConfig } from './config-store'
import type { ShortcutResult } from './shortcut'
import type { ServiceStatus } from './service-status'

export interface DesktopRoutes {
  getConfig(): DesktopConfig
  setConfig(config: DesktopConfig): Promise<boolean>
  shortcutStatus(): Promise<{ created: boolean; paths: string[] }>
  createShortcut(): Promise<ShortcutResult>
  removeShortcut(): Promise<ShortcutResult>
  /** 当前服务状态（壳落盘的 service.json + 端口探活；设置卡片显示服务地址）。 */
  serviceStatus(): Promise<ServiceStatus>
  /** DSH 安装版本（如 '0.1.3-alpha.2'）；无法确定返回 null（侧边栏版本徽标）。 */
  version(): Promise<string | null>
}

export function routeConfig(routes: DesktopRoutes) {
  return async (req: IncomingMessage, res: ServerResponse): Promise<void> => {
    if (req.method === 'GET') {
      sendJson(res, { ok: true, value: routes.getConfig() })
      return
    }
    if (req.method === 'PUT') {
      const body = await parseBody(req, res)
      if (body === undefined) return
      const next = normalizeConfig(body)
      const ok = await routes.setConfig(next)
      sendJson(
        res,
        ok
          ? { ok: true, value: next }
          : { ok: false, error: { code: 'write-failed', message: 'config write failed' } },
      )
      return
    }
    sendMethodNotAllowed(res)
  }
}

export function routeStatus(routes: DesktopRoutes) {
  return async (req: IncomingMessage, res: ServerResponse): Promise<void> => {
    if (req.method !== 'GET') {
      sendMethodNotAllowed(res)
      return
    }
    sendJson(res, { ok: true, ...(await routes.shortcutStatus()) })
  }
}

export function routeService(routes: DesktopRoutes) {
  return async (req: IncomingMessage, res: ServerResponse): Promise<void> => {
    if (req.method !== 'GET') {
      sendMethodNotAllowed(res)
      return
    }
    sendJson(res, { ok: true, ...(await routes.serviceStatus()) })
  }
}

export function routeVersion(routes: DesktopRoutes) {
  return async (req: IncomingMessage, res: ServerResponse): Promise<void> => {
    if (req.method !== 'GET') {
      sendMethodNotAllowed(res)
      return
    }
    const version = await routes.version()
    sendJson(
      res,
      version === null
        ? { ok: false, error: { code: 'version-unavailable', message: 'DSH version not detected' } }
        : { ok: true, value: version },
    )
  }
}

export function routeShortcut(routes: DesktopRoutes) {
  return async (req: IncomingMessage, res: ServerResponse): Promise<void> => {
    if (req.method !== 'POST') {
      sendMethodNotAllowed(res)
      return
    }
    const body = await parseBody(req, res)
    if (body === undefined) return
    // review Finding 2：字面 null body 走 bad-request 分支（?.action），不抛 TypeError
    const action = (body as { action?: string } | null)?.action
    if (action === 'create') {
      sendJson(res, { ok: true, result: await routes.createShortcut() })
    } else if (action === 'remove') {
      sendJson(res, { ok: true, result: await routes.removeShortcut() })
    } else {
      sendJson(res, {
        ok: false,
        error: { code: 'bad-request', message: 'action must be create|remove' },
      })
    }
  }
}

// 文件底部复制 usage-stats routes.ts 的 readBody / sendJson / sendMethodNotAllowed / parseBody
// （MAX_BODY_BYTES = 1 << 20，语义一致；parseBody 失败时已响应 bad-request 并返回 undefined）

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
