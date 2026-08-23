import type { IncomingMessage, ServerResponse } from 'node:http'
import type { SyncStatus } from './sync-service.js'
import type { PluginConfig } from './model.js'

export interface SyncRoutes {
  status(): Promise<SyncStatus>
  startLogin(): Promise<{ userCode: string; verificationUri: string; expiresIn: number }>
  loginStatus(): Promise<{
    state: 'pending' | 'success' | 'failed'
    error?: string
    account?: string | null
  }>
  logout(): Promise<void>
  syncNow(): Promise<{ result: 'pushed' | 'pulled' | 'no-change' | 'conflict' }>
  resolveConflict(choice: 'local' | 'remote'): Promise<{
    result: 'pushed' | 'pulled'
    installed?: { spec: string; ok: boolean; error?: string }[]
  }>
  history(): Promise<{ version: string; committedAt: string }[]>
  restore(
    version: string,
    passphrase?: string,
  ): Promise<{ installed: { spec: string; ok: boolean; error?: string }[] }>
  getConfig(): Promise<PluginConfig>
  setConfig(patch: Partial<PluginConfig>, oldPassphrase?: string): Promise<PluginConfig>
}

export type Handler = (req: IncomingMessage, res: ServerResponse) => void

const ok = (res: ServerResponse, value: unknown): void => {
  res.writeHead(200, { 'content-type': 'application/json' })
  res.end(JSON.stringify({ ok: true, value }))
}
const fail = (res: ServerResponse, code: string, message: string): void => {
  res.writeHead(200, { 'content-type': 'application/json' })
  res.end(JSON.stringify({ ok: false, error: { code, message } }))
}
const methodNotAllowed = (res: ServerResponse): void => {
  res.writeHead(405).end()
}

function readBody(req: IncomingMessage): Promise<string> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = []
    req.on('data', (c: Buffer) => chunks.push(c))
    req.on('end', () => resolve(Buffer.concat(chunks).toString('utf8')))
    req.on('error', reject)
  })
}

async function parseJson(
  req: IncomingMessage,
): Promise<{ ok: true; body: unknown } | { ok: false; error: string }> {
  try {
    return { ok: true, body: JSON.parse(await readBody(req)) }
  } catch {
    return { ok: false, error: 'invalid JSON body' }
  }
}

const internal = (res: ServerResponse, err: unknown): void => {
  fail(res, 'internal', err instanceof Error ? err.message : String(err))
}

export function routeStatus(routes: SyncRoutes): Handler {
  return async (req, res) => {
    if (req.method !== 'GET') return methodNotAllowed(res)
    try {
      ok(res, await routes.status())
    } catch (err) {
      internal(res, err)
    }
  }
}

export function routeLogin(routes: SyncRoutes): Handler {
  return async (req, res) => {
    if (req.method !== 'POST') return methodNotAllowed(res)
    try {
      ok(res, await routes.startLogin())
    } catch (err) {
      internal(res, err)
    }
  }
}

export function routeLoginStatus(routes: SyncRoutes): Handler {
  return async (req, res) => {
    if (req.method !== 'GET') return methodNotAllowed(res)
    try {
      ok(res, await routes.loginStatus())
    } catch (err) {
      internal(res, err)
    }
  }
}

export function routeLogout(routes: SyncRoutes): Handler {
  return async (req, res) => {
    if (req.method !== 'POST') return methodNotAllowed(res)
    try {
      await routes.logout()
      ok(res, {})
    } catch (err) {
      internal(res, err)
    }
  }
}

export function routeSyncNow(routes: SyncRoutes): Handler {
  return async (req, res) => {
    if (req.method !== 'POST') return methodNotAllowed(res)
    try {
      ok(res, await routes.syncNow())
    } catch (err) {
      internal(res, err)
    }
  }
}

export function routeConflictsResolve(routes: SyncRoutes): Handler {
  return async (req, res) => {
    if (req.method !== 'POST') return methodNotAllowed(res)
    try {
      const parsed = await parseJson(req)
      if (!parsed.ok) return fail(res, 'bad-request', parsed.error)
      const choice = (parsed.body as { choice?: unknown }).choice
      if (choice !== 'local' && choice !== 'remote')
        return fail(res, 'bad-request', 'choice must be local|remote')
      ok(res, await routes.resolveConflict(choice))
    } catch (err) {
      internal(res, err)
    }
  }
}

export function routeHistory(routes: SyncRoutes): Handler {
  return async (req, res) => {
    if (req.method !== 'GET') return methodNotAllowed(res)
    try {
      ok(res, await routes.history())
    } catch (err) {
      internal(res, err)
    }
  }
}

export function routeRestore(routes: SyncRoutes): Handler {
  return async (req, res) => {
    if (req.method !== 'POST') return methodNotAllowed(res)
    try {
      const parsed = await parseJson(req)
      if (!parsed.ok) return fail(res, 'bad-request', parsed.error)
      const body = parsed.body as { version?: unknown; passphrase?: unknown }
      if (typeof body.version !== 'string' || body.version === '')
        return fail(res, 'bad-request', 'missing version')
      ok(
        res,
        await routes.restore(
          body.version,
          typeof body.passphrase === 'string' ? body.passphrase : undefined,
        ),
      )
    } catch (err) {
      internal(res, err)
    }
  }
}

export function routeConfig(routes: SyncRoutes): Handler {
  return async (req, res) => {
    if (req.method === 'GET') {
      try {
        ok(res, await routes.getConfig())
      } catch (err) {
        internal(res, err)
      }
      return
    }
    if (req.method === 'PUT') {
      try {
        const parsed = await parseJson(req)
        if (!parsed.ok) return fail(res, 'bad-request', parsed.error)
        const body = parsed.body as Partial<PluginConfig> & { oldPassphrase?: unknown }
        ok(
          res,
          await routes.setConfig(
            body,
            typeof body.oldPassphrase === 'string' ? body.oldPassphrase : undefined,
          ),
        )
      } catch (err) {
        internal(res, err)
      }
      return
    }
    methodNotAllowed(res)
  }
}
