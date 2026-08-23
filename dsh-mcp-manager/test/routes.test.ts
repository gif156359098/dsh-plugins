import { EventEmitter } from 'node:events'
import { mkdtempSync, rmSync } from 'node:fs'
import type { IncomingMessage, ServerResponse } from 'node:http'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import type { McpServerEntry } from '../src/model.js'
import { createPatchStore } from '../src/patch-store.js'
import { routeAdopt, routeEntry, routeList, routeTest, type McpRoutes } from '../src/routes.js'
import { createMcpRoutes, type McpWiring } from '../src/wiring.js'

function entry(over: Partial<McpServerEntry>): McpServerEntry {
  return {
    id: 'mcp-a',
    serverName: 'a',
    transport: 'stdio',
    command: 'npx',
    args: [],
    env: {},
    cwd: '',
    toolCallTimeoutMs: 60000,
    failOnStartupError: false,
    reconnect: { enabled: true, initialDelayMs: 500, maxDelayMs: 30000, maxAttempts: 10 },
    disabled: false,
    ...over,
    headers: over.headers ?? {},
  }
}

class FakeRes {
  status = 0
  body = ''
  writeHead(status: number) {
    this.status = status
    return this
  }
  end(body = '') {
    this.body = body
    return this
  }
}

function fakeReq(method: string, body?: string, url = '/mcp-manager/list'): IncomingMessage {
  const req = new EventEmitter() as IncomingMessage
  ;(req as { method?: string }).method = method
  ;(req as { url?: string }).url = url
  if (body !== undefined) {
    queueMicrotask(() => {
      req.emit('data', Buffer.from(body))
      req.emit('end')
    })
  } else {
    queueMicrotask(() => req.emit('end'))
  }
  return req
}

function routes(over: Partial<McpRoutes> = {}): McpRoutes {
  return {
    list: async () => ({
      managed: [entry({})],
      external: [],
      statuses: { 'mcp-a': 'online' },
      fileOk: true,
    }),
    saveEntry: async () => ({ ok: true }),
    deleteEntry: async () => ({ ok: true }),
    adopt: async () => ({ ok: true }),
    test: async () => ({ ok: true, tools: ['t1'] }),
    ...over,
  }
}

async function call(
  handler: (req: IncomingMessage, res: ServerResponse) => void,
  req: IncomingMessage,
) {
  const res = new FakeRes()
  await handler(req, res as unknown as ServerResponse)
  return res
}

describe('routeList', () => {
  it('GET → ok:true + 快照', async () => {
    const res = await call(routeList(routes()), fakeReq('GET'))
    expect(res.status).toBe(200)
    const body = JSON.parse(res.body)
    expect(body.ok).toBe(true)
    expect(body.value.managed[0].id).toBe('mcp-a')
    expect(body.value.statuses['mcp-a']).toBe('online')
  })
  it('非 GET → 405', async () => {
    const res = await call(routeList(routes()), fakeReq('POST', '{}'))
    expect(res.status).toBe(405)
  })
})

describe('routeEntry', () => {
  it('PUT 合法条目 → ok:true 且透传 saveEntry', async () => {
    const saved: unknown[] = []
    const res = await call(
      routeEntry(
        routes({
          saveEntry: async (e) => {
            saved.push(e)
            return { ok: true }
          },
        }),
      ),
      fakeReq('PUT', JSON.stringify(entry({}))),
    )
    expect(res.status).toBe(200)
    expect(JSON.parse(res.body).ok).toBe(true)
    expect(saved).toHaveLength(1)
  })
  it('坏 JSON → bad-request', async () => {
    const res = await call(routeEntry(routes()), fakeReq('PUT', 'not json'))
    expect(JSON.parse(res.body).error.code).toBe('bad-request')
  })
  it('保存失败 → ok:false + error', async () => {
    const res = await call(
      routeEntry(
        routes({
          saveEntry: async () => ({ ok: false, error: 'id 已存在' }),
        }),
      ),
      fakeReq('PUT', JSON.stringify(entry({}))),
    )
    const body = JSON.parse(res.body)
    expect(body.ok).toBe(false)
    expect(body.error.message).toContain('id 已存在')
  })
  it('DELETE → 透传 query id 删除', async () => {
    const seen: string[] = []
    const res = await call(
      routeEntry(
        routes({
          deleteEntry: async (id) => {
            seen.push(id)
            return { ok: true }
          },
        }),
      ),
      fakeReq('DELETE', undefined, '/mcp-manager/entry?id=mcp-a'),
    )
    expect(res.status).toBe(200)
    expect(JSON.parse(res.body).ok).toBe(true)
    expect(seen).toEqual(['mcp-a'])
  })
  it('非 PUT/DELETE → 405', async () => {
    const res = await call(routeEntry(routes()), fakeReq('GET'))
    expect(res.status).toBe(405)
  })
})

describe('routeTest', () => {
  it('POST → 透传结果', async () => {
    const res = await call(routeTest(routes()), fakeReq('POST', JSON.stringify(entry({}))))
    expect(JSON.parse(res.body).value.tools).toEqual(['t1'])
  })
  it('服务抛错 → ok:false internal 不崩溃', async () => {
    const res = await call(
      routeTest(
        routes({
          test: async () => {
            throw new Error('boom')
          },
        }),
      ),
      fakeReq('POST', JSON.stringify(entry({}))),
    )
    const body = JSON.parse(res.body)
    expect(body.ok).toBe(false)
    expect(body.error.code).toBe('internal')
  })
  it('非 POST → 405', async () => {
    const res = await call(routeTest(routes()), fakeReq('GET'))
    expect(res.status).toBe(405)
  })
})

describe('routeAdopt', () => {
  it('POST {id} → 透传 id 接管', async () => {
    const seen: string[] = []
    const res = await call(
      routeAdopt(
        routes({
          adopt: async (id) => {
            seen.push(id)
            return { ok: true }
          },
        }),
      ),
      fakeReq('POST', JSON.stringify({ id: 'mcp-handmade' })),
    )
    expect(res.status).toBe(200)
    expect(JSON.parse(res.body).ok).toBe(true)
    expect(seen).toEqual(['mcp-handmade'])
  })
  it('缺 id / 接管失败 → ok:false', async () => {
    const noId = await call(routeAdopt(routes()), fakeReq('POST', JSON.stringify({})))
    expect(JSON.parse(noId.body).ok).toBe(false)
    const failed = await call(
      routeAdopt(
        routes({
          adopt: async () => ({ ok: false, error: '外部条目不存在: x' }),
        }),
      ),
      fakeReq('POST', JSON.stringify({ id: 'x' })),
    )
    const body = JSON.parse(failed.body)
    expect(body.ok).toBe(false)
    expect(body.error.message).toContain('外部条目不存在')
  })
  it('坏 JSON / 非 POST → 400/405', async () => {
    const bad = await call(routeAdopt(routes()), fakeReq('POST', 'not json'))
    expect(JSON.parse(bad.body).error.code).toBe('bad-request')
    const method = await call(routeAdopt(routes()), fakeReq('GET'))
    expect(method.status).toBe(405)
  })
})

describe('createMcpRoutes', () => {
  it('PUT 更新已有 id 的条目应成功（自身 id 不参与冲突检测）', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'dsh-mcp-manager-'))
    try {
      const store = createPatchStore(join(dir, 'cordis.patch.yml'))
      const wiring: McpWiring = {
        store,
        tracker: {
          setEntries: () => {},
          getStatuses: () => ({}),
          refresh: () => {},
        },
        test: async () => ({ ok: true }),
      }
      const routes = createMcpRoutes((name) => (name === 'mcpManagerWiring' ? wiring : undefined))
      const first = await routes.saveEntry(entry({}))
      expect(first.ok).toBe(true)
      const updated = await routes.saveEntry(entry({ serverName: 'a-renamed' }))
      expect(updated.ok).toBe(true)
      const snap = store.read()
      expect(snap.managed).toHaveLength(1)
      expect(snap.managed[0].serverName).toBe('a-renamed')
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  })
})
