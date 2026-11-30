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

const stub = (over: Partial<SubagentModelsRoutes> = {}): SubagentModelsRoutes => ({
  describe: (id) => ({ sessionId: id ?? null }),
  sync: async () => ({ ok: true }),
  diag: () => ({ settingsAvailable: true }),
  ...over,
})

describe('routes', () => {
  it('GET /subagent-models/session 返回 describe 信封', async () => {
    const h = mount(stub({ describe: (id) => ({ sessionId: id ?? null, ok: true }) }))
    const r = await invoke(
      h['/subagent-models/session'],
      'GET',
      '/subagent-models/session?sessionId=s1',
    )
    expect(r.status).toBe(200)
    expect(r.json.ok).toBe(true)
    expect(r.json.value.sessionId).toBe('s1')
  })

  it('GET /diag 返回诊断信封', async () => {
    const h = mount(stub({ diag: () => ({ settingsAvailable: true, found: true, revision: 3 }) }))
    const r = await invoke(h['/subagent-models/diag'], 'GET', '/subagent-models/diag')
    expect(r.json.ok).toBe(true)
    expect(r.json.value.found).toBe(true)
  })

  it('GET 拒绝非 GET', async () => {
    const h = mount(stub())
    const r = await invoke(h['/subagent-models/session'], 'POST', '/subagent-models/session')
    expect(r.status).toBe(405)
  })

  it('POST /sync 要求 sessionId', async () => {
    const h = mount(stub())
    const r = await invoke(h['/subagent-models/sync'], 'POST', '/subagent-models/sync', {})
    expect(r.json.ok).toBe(false)
    expect(r.json.error.code).toBe('bad-request')
  })

  it('POST /sync 透传 target 与 mode', async () => {
    const seen: unknown[] = []
    const h = mount(
      stub({
        sync: async (input) => {
          seen.push(input)
          return { ok: true, global: { status: 'updated', added: 1, removed: 0, total: 2 } }
        },
      }),
    )
    const r = await invoke(h['/subagent-models/sync'], 'POST', '/subagent-models/sync', {
      sessionId: 's1',
      target: 'global',
      mode: 'full',
    })
    expect(seen).toEqual([{ sessionId: 's1', target: 'global', mode: 'full' }])
    expect(r.json.ok).toBe(true)
    expect(r.json.value.global.added).toBe(1)
  })

  it('POST /sync 缺省 target 为 both、非法 mode 被丢弃', async () => {
    const seen: any[] = []
    const h = mount(
      stub({
        sync: async (input) => {
          seen.push(input)
          return { ok: true }
        },
      }),
    )
    await invoke(h['/subagent-models/sync'], 'POST', '/subagent-models/sync', {
      sessionId: 's1',
      mode: 'weird',
    })
    expect(seen[0]).toEqual({ sessionId: 's1', target: 'both' })
  })

  it('POST /sync 错误信封透传', async () => {
    const h = mount(
      stub({ sync: async () => ({ ok: false, error: { code: 'no-session', message: 'x' } }) }),
    )
    const r = await invoke(h['/subagent-models/sync'], 'POST', '/subagent-models/sync', {
      sessionId: 's1',
    })
    expect(r.json.ok).toBe(false)
    expect(r.json.error.code).toBe('no-session')
  })
})
