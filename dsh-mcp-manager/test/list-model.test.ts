import { describe, expect, it, vi } from 'vitest'
import { createListModel } from '../src/client/list-model.js'
import { createMcpApi } from '../src/client/api.js'
import type { McpServerEntry } from '../src/model.js'

function entry(over: Partial<McpServerEntry> = {}): McpServerEntry {
  return {
    id: 'mcp-a',
    serverName: 'a',
    transport: 'stdio',
    command: 'npx',
    args: [],
    env: {},
    cwd: '',
    headers: {},
    toolCallTimeoutMs: 60000,
    failOnStartupError: false,
    reconnect: { enabled: true, initialDelayMs: 500, maxDelayMs: 30000, maxAttempts: 10 },
    disabled: false,
    ...over,
  }
}

describe('createListModel', () => {
  it('refresh 拉取列表并合并状态', async () => {
    const api = createMcpApi(
      vi.fn(
        async () =>
          ({
            ok: true,
            status: 200,
            json: async () => ({
              ok: true,
              value: {
                managed: [entry()],
                external: [],
                statuses: { 'mcp-a': 'online' },
                fileOk: true,
              },
            }),
          }) as Response,
      ),
    )
    const model = createListModel(api)
    await model.refresh()
    const snap = model.getSnapshot()
    expect(snap.status).toBe('ready')
    expect(snap.managed).toHaveLength(1)
    expect(snap.statuses['mcp-a']).toBe('online')
  })
  it('刷新失败 → status error + errorMessage', async () => {
    const api = createMcpApi(
      vi.fn(async () => {
        throw new Error('offline')
      }),
    )
    const model = createListModel(api)
    await model.refresh()
    const snap = model.getSnapshot()
    expect(snap.status).toBe('error')
    expect(snap.errorMessage).toContain('offline')
  })
  it('save 成功 → 回读列表、清空编辑态；失败 → errorMessage 保留编辑态', async () => {
    let fail = false
    const fetch = vi.fn(async (input: string, init?: RequestInit) => {
      if (init?.method === 'PUT' && fail) {
        return {
          ok: true,
          status: 200,
          json: async () => ({ ok: false, error: { code: 'validation', message: 'id 已存在' } }),
        } as Response
      }
      return {
        ok: true,
        status: 200,
        json: async () => ({
          ok: true,
          value: { managed: [entry()], external: [], statuses: {}, fileOk: true },
        }),
      } as Response
    })
    const model = createListModel(createMcpApi(fetch as never))
    await model.refresh()
    model.beginAdd()
    expect(model.getSnapshot().editing?.kind).toBe('new')
    fail = true
    const ok1 = await model.save(entry({ id: 'mcp-x', serverName: 'x' }))
    expect(ok1).toBe(false)
    expect(model.getSnapshot().editing?.kind).toBe('new')
    fail = false
    const ok2 = await model.save(entry({ id: 'mcp-x', serverName: 'x' }))
    expect(ok2).toBe(true)
    expect(model.getSnapshot().editing).toBeNull()
  })
  it('test 结果写入 testResult', async () => {
    const api = createMcpApi(
      vi.fn(
        async () =>
          ({
            ok: true,
            status: 200,
            json: async () => ({ ok: true, value: { ok: true, tools: ['t1'] } }),
          }) as Response,
      ),
    )
    const model = createListModel(api)
    await model.test(entry())
    expect(model.getSnapshot().testResult).toEqual({ id: 'mcp-a', ok: true, tools: ['t1'] })
  })
  it('adopt 成功 → POST 透传 id 并回读列表；失败 → errorMessage', async () => {
    let adopted = false
    const fetch = vi.fn(async (input: string, init?: RequestInit) => {
      if (init?.method === 'POST' && input === '/mcp-manager/adopt') {
        const body = JSON.parse(String(init.body))
        adopted = body.id === 'mcp-h'
        return {
          ok: true,
          status: 200,
          json: async () => ({ ok: true, value: {} }),
        } as Response
      }
      return {
        ok: true,
        status: 200,
        json: async () => ({
          ok: true,
          value: {
            managed: adopted ? [entry({ id: 'mcp-h', serverName: 'handmade' })] : [],
            external: adopted ? [] : [entry({ id: 'mcp-h', serverName: 'handmade' })],
            statuses: {},
            fileOk: true,
          },
        }),
      } as Response
    })
    const model = createListModel(createMcpApi(fetch as never))
    await model.refresh()
    expect(model.getSnapshot().external).toHaveLength(1)
    const ok1 = await model.adopt('mcp-h')
    expect(ok1).toBe(true)
    expect(adopted).toBe(true)
    expect(model.getSnapshot().managed).toHaveLength(1)
    expect(model.getSnapshot().external).toHaveLength(0)
    // 失败路径
    const failFetch = vi.fn(async (input: string, init?: RequestInit) => {
      if (init?.method === 'POST') {
        return {
          ok: true,
          status: 200,
          json: async () => ({
            ok: false,
            error: { code: 'validation', message: 'serverName 已存在' },
          }),
        } as Response
      }
      return {
        ok: true,
        status: 200,
        json: async () => ({
          ok: true,
          value: { managed: [], external: [], statuses: {}, fileOk: true },
        }),
      } as Response
    })
    const failModel = createListModel(createMcpApi(failFetch as never))
    const ok2 = await failModel.adopt('mcp-x')
    expect(ok2).toBe(false)
    expect(failModel.getSnapshot().errorMessage).toContain('serverName 已存在')
  })
})
