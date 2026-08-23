import { describe, expect, it } from 'vitest'
import { createSyncApi } from '../src/client/api.js'
import type { FetchLike } from '../src/client/api.js'

function mockFetch(
  handler: (url: string, init?: RequestInit) => { ok: boolean; body: unknown },
): FetchLike {
  return (async (input: string, init?: RequestInit) => {
    const r = handler(input, init)
    return {
      ok: r.ok,
      status: r.ok ? 200 : 500,
      json: async () => r.body,
    } as Response
  }) as FetchLike
}

describe('createSyncApi', () => {
  it('status GET → 解析 value', async () => {
    const api = createSyncApi(
      mockFetch((url) => {
        expect(url).toBe('/dsh-settings-sync/status')
        return { ok: true, body: { ok: true, value: { loggedIn: true } } }
      }),
    )
    const r = await api.status()
    expect(r.ok).toBe(true)
    if (r.ok) expect(r.value).toMatchObject({ loggedIn: true })
  })
  it('错误包络 → { ok: false }', async () => {
    const api = createSyncApi(mockFetch(() => ({ ok: false, body: {} })))
    expect((await api.status()).ok).toBe(false)
  })
  it('restore 带 passphrase → POST body 正确', async () => {
    const api = createSyncApi(
      mockFetch((_url, init) => {
        const body = JSON.parse(String(init?.body)) as { version: string; passphrase?: string }
        expect(body).toEqual({ version: 'v2', passphrase: '口令' })
        return { ok: true, body: { ok: true, value: { installed: [] } } }
      }),
    )
    const r = await api.restore('v2', '口令')
    expect(r.ok).toBe(true)
  })
})
