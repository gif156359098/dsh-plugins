import { afterEach, describe, expect, it, vi } from 'vitest'
import { getConfig, putConfig } from '../src/client/config-api'

function stubFetch(handler: (url: string, init: RequestInit) => Promise<Response>): void {
  vi.stubGlobal('fetch', vi.fn(handler))
}
afterEach(() => {
  vi.unstubAllGlobals()
})

describe('config-api', () => {
  it('GETs the current config', async () => {
    let seen: { url: string; init: RequestInit } | null = null
    stubFetch(async (url, init) => {
      seen = { url, init }
      return new Response(
        JSON.stringify({
          ok: true,
          value: {
            enabled: false,
            peakWindows: '8-10',
            prices: [],
            retentionDays: 30,
            refreshSeconds: 60,
          },
        }),
        { status: 200 },
      )
    })
    const r = await getConfig()
    expect(seen!.url).toBe('/usage-stats/config')
    expect(seen!.init.method).toBe('GET')
    expect(r.ok).toBe(true)
    if (r.ok) expect(r.value.retentionDays).toBe(30)
  })
  it('PUTs the full config', async () => {
    let seen: { url: string; init: RequestInit } | null = null
    stubFetch(async (url, init) => {
      seen = { url, init }
      return new Response(JSON.stringify({ ok: true, value: {} }), { status: 200 })
    })
    const cfg = {
      enabled: true,
      peakWindows: '9-12,14-18',
      prices: [],
      retentionDays: 0,
      refreshSeconds: 15,
    }
    const r = await putConfig(cfg)
    expect(seen!.init.method).toBe('PUT')
    expect(JSON.parse(String(seen!.init.body))).toEqual(cfg)
    expect(r.ok).toBe(true)
  })
  it('maps ok:false and transport failures', async () => {
    stubFetch(
      async () =>
        new Response(
          JSON.stringify({ ok: false, error: { code: 'internal', message: 'write failed' } }),
          { status: 200 },
        ),
    )
    const r1 = await getConfig()
    expect(r1.ok).toBe(false)
    if (!r1.ok) expect(r1.error.code).toBe('internal')
    stubFetch(async () => new Response('x', { status: 503 }))
    const r2 = await putConfig({})
    expect(r2.ok).toBe(false)
    if (!r2.ok) {
      expect(r2.error.code).toBe('transport')
      expect(r2.error.message).toContain('HTTP 503')
    }
  })
})
