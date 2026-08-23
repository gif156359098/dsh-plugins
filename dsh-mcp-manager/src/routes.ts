import type { IncomingMessage, ServerResponse } from 'node:http'
import type { McpServerEntry } from './model.js'
import type { ServerStatus } from './status-tracker.js'

export interface ListValue {
  managed: McpServerEntry[]
  external: McpServerEntry[]
  statuses: Record<string, ServerStatus>
  fileOk: boolean
  fileError?: string
}
export type SaveValue = { ok: boolean; error?: string }
export type DeleteValue = { ok: boolean; error?: string }
export type TestValue = { ok: boolean; tools?: string[]; error?: string }

export interface McpRoutes {
  list(): Promise<ListValue>
  saveEntry(entry: unknown): Promise<SaveValue>
  deleteEntry(id: string): Promise<DeleteValue>
  adopt(id: string): Promise<SaveValue>
  test(entry: unknown): Promise<TestValue>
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

export function routeList(routes: McpRoutes): Handler {
  return async (req, res) => {
    if (req.method !== 'GET') return methodNotAllowed(res)
    try {
      ok(res, await routes.list())
    } catch (err) {
      internal(res, err)
    }
  }
}

/** `/mcp-manager/entry`：PUT 保存（body 为条目 JSON），DELETE 删除（query id）。 */
export function routeEntry(routes: McpRoutes): Handler {
  return async (req, res) => {
    if (req.method === 'PUT') {
      try {
        const parsed = await parseJson(req)
        if (!parsed.ok) return fail(res, 'bad-request', parsed.error)
        const outcome = await routes.saveEntry(parsed.body)
        if (outcome.ok) return ok(res, {})
        fail(res, 'validation', outcome.error ?? 'save failed')
      } catch (err) {
        internal(res, err)
      }
      return
    }
    if (req.method === 'DELETE') {
      try {
        const url = new URL(req.url ?? '/', 'http://dsh.local')
        const id = url.searchParams.get('id')
        const outcome = await routes.deleteEntry(id ?? '')
        if (outcome.ok) return ok(res, {})
        fail(res, 'validation', outcome.error ?? 'delete failed')
      } catch (err) {
        internal(res, err)
      }
      return
    }
    methodNotAllowed(res)
  }
}

export function routeTest(routes: McpRoutes): Handler {
  return async (req, res) => {
    if (req.method !== 'POST') return methodNotAllowed(res)
    try {
      const parsed = await parseJson(req)
      if (!parsed.ok) return fail(res, 'bad-request', parsed.error)
      ok(res, await routes.test(parsed.body))
    } catch (err) {
      internal(res, err)
    }
  }
}

/** `/mcp-manager/adopt`：POST 接管外部条目（body `{ id }`）。 */
export function routeAdopt(routes: McpRoutes): Handler {
  return async (req, res) => {
    if (req.method !== 'POST') return methodNotAllowed(res)
    try {
      const parsed = await parseJson(req)
      if (!parsed.ok) return fail(res, 'bad-request', parsed.error)
      const body = parsed.body as { id?: unknown }
      const id = typeof body?.id === 'string' ? body.id : ''
      if (id === '') return fail(res, 'bad-request', 'missing id')
      const outcome = await routes.adopt(id)
      if (outcome.ok) return ok(res, {})
      fail(res, 'validation', outcome.error ?? 'adopt failed')
    } catch (err) {
      internal(res, err)
    }
  }
}
