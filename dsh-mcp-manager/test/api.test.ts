import { describe, expect, it, vi } from 'vitest'
import { createMcpApi } from '../src/client/api.js'

type FetchLike = (input: string, init?: RequestInit) => Promise<Response>

function okFetch(payload: unknown) {
  return vi.fn<FetchLike>(
    async () =>
      ({ ok: true, status: 200, json: async () => ({ ok: true, value: payload }) }) as Response,
  )
}

describe('createMcpApi', () => {
  it('list 解析响应', async () => {
    const fetch = okFetch({ managed: [], external: [], statuses: {}, fileOk: true })
    const api = createMcpApi(fetch)
    const r = await api.list()
    expect(r.ok).toBe(true)
    if (r.ok) expect(r.value.fileOk).toBe(true)
    expect(fetch).toHaveBeenCalledWith(
      '/mcp-manager/list',
      expect.objectContaining({ method: 'GET' }),
    )
  })
  it('save 发送 JSON body', async () => {
    const fetch = okFetch({})
    const api = createMcpApi(fetch)
    await api.save({ id: 'mcp-a', serverName: 'a', transport: 'stdio', command: 'npx' } as never)
    const [, init] = fetch.mock.calls[0]
    expect(init?.method).toBe('PUT')
    expect(JSON.parse(String(init?.body))).toMatchObject({ id: 'mcp-a' })
  })
  it('remove 带 query id', async () => {
    const fetch = okFetch({})
    const api = createMcpApi(fetch)
    await api.remove('mcp-a')
    expect(fetch.mock.calls[0][0]).toBe('/mcp-manager/entry?id=mcp-a')
    expect(fetch.mock.calls[0][1]?.method).toBe('DELETE')
  })
  it('HTTP 非 ok → ok:false transport', async () => {
    const fetch = vi.fn(async () => ({ ok: false, status: 500 }) as Response)
    const api = createMcpApi(fetch)
    const r = await api.list()
    expect(r.ok).toBe(false)
  })
  it('服务端 ok:false 透传 code/message', async () => {
    const fetch = vi.fn(
      async () =>
        ({
          ok: true,
          status: 200,
          json: async () => ({ ok: false, error: { code: 'validation', message: 'id 已存在' } }),
        }) as Response,
    )
    const api = createMcpApi(fetch)
    const r = await api.save({} as never)
    expect(r.ok).toBe(false)
    if (!r.ok) expect(r.error.message).toBe('id 已存在')
  })
  it('网络异常 → ok:false', async () => {
    const fetch = vi.fn(async () => {
      throw new Error('offline')
    })
    const api = createMcpApi(fetch)
    const r = await api.test({} as never)
    expect(r.ok).toBe(false)
  })
})
