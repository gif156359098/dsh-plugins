/* eslint-disable @typescript-eslint/no-explicit-any */
import { Readable } from 'node:stream'
import { describe, expect, it } from 'vitest'
import { registerSubagentModelsRoutes, type SubagentModelsRoutes } from '../src/routes.js'

function mount(routes: SubagentModelsRoutes) {
  const handlers: Record<string, (req: any, res: any) => void> = {}
  const webServer = {
    register(route: { path: string; handler: (req: any, res: any) => void }) {
      handlers[route.path] = route.handler
      return () => undefined
    },
  }
  registerSubagentModelsRoutes((cb: any) => cb(), webServer as any, routes)
  return handlers
}

function invoke(
  handler: any,
  method: string,
  url: string,
  body?: unknown,
): Promise<{ status: number; json: any }> {
  return new Promise((resolve) => {
    const req: any = new Readable({ read() {} })
    req.method = method
    req.url = url
    const res: any = {
      statusCode: 200,
      writeHead(s: number) {
        this.statusCode = s
      },
      end(t: string) {
        resolve({ status: this.statusCode, json: JSON.parse(t) })
      },
    }
    handler(req, res)
    if (body !== undefined) req.push(Buffer.from(JSON.stringify(body)))
    req.push(null)
  })
}

describe('routes', () => {
  it('GET /subagent-models/session returns describe envelope', async () => {
    const h = mount({
      describe: (id) => ({ sessionId: id ?? null, current: [], ok: true }),
      apply: async () => ({ ok: true }),
    })
    const r = await invoke(
      h['/subagent-models/session'],
      'GET',
      '/subagent-models/session?sessionId=s1',
    )
    expect(r.status).toBe(200)
    expect(r.json.ok).toBe(true)
    expect(r.json.value.sessionId).toBe('s1')
  })

  it('GET rejects non-GET', async () => {
    const h = mount({ describe: () => ({}), apply: async () => ({ ok: true }) })
    const r = await invoke(h['/subagent-models/session'], 'POST', '/subagent-models/session')
    expect(r.status).toBe(405)
  })

  it('POST /apply requires sessionId', async () => {
    const h = mount({ describe: () => ({}), apply: async () => ({ ok: true }) })
    const r = await invoke(h['/subagent-models/apply'], 'POST', '/subagent-models/apply', {})
    expect(r.json.ok).toBe(false)
    expect(r.json.error.code).toBe('bad-request')
  })

  it('POST /apply success passes value through', async () => {
    const h = mount({
      describe: () => ({}),
      apply: async () => ({ ok: true, result: { status: 'updated' } }),
    })
    const r = await invoke(h['/subagent-models/apply'], 'POST', '/subagent-models/apply', {
      sessionId: 's1',
    })
    expect(r.json.ok).toBe(true)
    expect(r.json.value.result.status).toBe('updated')
  })

  it('POST /apply error envelope passes through', async () => {
    const h = mount({
      describe: () => ({}),
      apply: async () => ({ ok: false, error: { code: 'no-session', message: 'x' } }),
    })
    const r = await invoke(h['/subagent-models/apply'], 'POST', '/subagent-models/apply', {
      sessionId: 's1',
    })
    expect(r.json.ok).toBe(false)
    expect(r.json.error.code).toBe('no-session')
  })
})
