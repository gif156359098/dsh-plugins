import { afterEach, describe, expect, it, vi } from 'vitest'
import { usageApi } from '../src/client/usage-api'

const summaryValue = {
  totals: {
    requests: 1,
    inputHit: 0,
    inputMiss: 0,
    output: 0,
    tokens: 0,
    costPeak: 0,
    costOff: 0,
    cost: 0,
    models: 0,
  },
  byModel: [],
  daily: [],
  hourly: [],
  meta: { enabled: true, unPricedModels: [], corruptedCount: 0, since: null },
}

function stubFetch(handler: (url: string, init: RequestInit) => Promise<Response>): void {
  vi.stubGlobal('fetch', vi.fn(handler))
}
afterEach(() => {
  vi.unstubAllGlobals()
})

describe('usageApi', () => {
  it('POSTs the range to /usage-stats/summary and returns the value', async () => {
    let seen: { url: string; init: RequestInit } | null = null
    stubFetch(async (url, init) => {
      seen = { url, init }
      return new Response(JSON.stringify({ ok: true, value: summaryValue }), {
        status: 200,
        headers: { 'content-type': 'application/json' },
      })
    })
    const r = await usageApi().summary({ range: '7d' })
    expect(seen!.url).toBe('/usage-stats/summary')
    expect(seen!.init.method).toBe('POST')
    expect(JSON.parse(String(seen!.init.body))).toEqual({ range: '7d' })
    expect(r.ok).toBe(true)
    if (r.ok) expect(r.value.totals.requests).toBe(1)
  })
  it('maps ok:false envelopes', async () => {
    stubFetch(
      async () =>
        new Response(JSON.stringify({ ok: false, error: { code: 'internal', message: 'boom' } }), {
          status: 200,
        }),
    )
    const r = await usageApi().summary({ range: 'today' })
    expect(r.ok).toBe(false)
    if (!r.ok) expect(r.error.code).toBe('internal')
  })
  it('degrades non-2xx responses to a transport error', async () => {
    stubFetch(async () => new Response('nope', { status: 500 }))
    const r = await usageApi().summary({ range: 'today' })
    expect(r.ok).toBe(false)
    if (!r.ok) {
      expect(r.error.code).toBe('transport')
      expect(r.error.message).toContain('HTTP 500')
    }
  })
  it('degrades malformed bodies instead of crashing', async () => {
    stubFetch(async () => new Response('not json', { status: 200 }))
    const r = await usageApi().summary({ range: 'today' })
    expect(r.ok).toBe(false)
    if (!r.ok) expect(r.error.code).toBe('transport')
  })
  it('wraps fetch throws', async () => {
    stubFetch(async () => {
      throw new Error('network down')
    })
    const r = await usageApi().summary({ range: 'today' })
    expect(r.ok).toBe(false)
    if (!r.ok) expect(r.error.message).toContain('network down')
  })
})
