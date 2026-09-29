import { EventEmitter } from 'node:events'
import type { IncomingMessage, ServerResponse } from 'node:http'
import { describe, expect, it } from 'vitest'
import type { QueryResult, Range } from '../src/query'
import { DEFAULT_CONFIG } from '../src/config-store'
import {
  SESSION_DETAIL_MAX_ROWS,
  routeCatalog,
  routeConfig,
  routeSessionDetail,
  routeStatus,
  routeSummary,
  routeSyncPrices,
  type UsageRoutes,
} from '../src/routes'
import type { SyncPriceOutcome } from '../src/sync-prices'

const emptyBucket = () => ({
  requests: 0,
  input: 0,
  cacheRead: 0,
  cacheWrite: 0,
  output: 0,
  reasoning: 0,
  tokens: 0,
  cost: 0,
  costPeak: 0,
  tokenPeak: 0,
  costOff: 0,
  tokenOff: 0,
})

const summary = (over: Partial<QueryResult> = {}): QueryResult => ({
  totals: { ...emptyBucket(), sessions: 0 },
  byProject: [],
  byDepth: { main: emptyBucket(), subagent: emptyBucket() },
  byModel: [],
  daily: [],
  hourly: Array.from({ length: 24 }, (_, hour) => ({
    hour,
    tokens: 0,
    cost: 0,
    tokenPeak: 0,
    tokenOff: 0,
    costPeak: 0,
    costOff: 0,
    input: 0,
    cacheRead: 0,
    output: 0,
    reasoning: 0,
  })),
  sessions: [],
  meta: { unPricedModels: [], failedSessions: 0, degraded: false, enabled: true, since: null },
  ...over,
})

class FakeRes {
  status = 0
  headers: Record<string, string> = {}
  body = ''
  writeHead(status: number, headers: Record<string, string>) {
    this.status = status
    this.headers = headers
    return this
  }
  end(body = '') {
    this.body = body
    return this
  }
}

function fakeReq(method: string, body?: string): IncomingMessage {
  const req = new EventEmitter() as IncomingMessage
  ;(req as { method?: string }).method = method
  ;(req as { url?: string }).url = '/usage-stats/summary'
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

function routes(over: Partial<UsageRoutes> = {}): UsageRoutes {
  return {
    summary: async () => summary(),
    getConfig: () => DEFAULT_CONFIG,
    setConfig: async () => true,
    // syncPrices 缺省 undefined → routeSyncPrices 返回 internal（测试覆盖）
    // catalog 缺省空目录：llm service 缺席时 host 的降级形态
    catalog: async () => ({ providers: [] }),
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

describe('routeSummary', () => {
  it('serves a summary for a valid range', async () => {
    const h = routeSummary(routes())
    const res = await call(h, fakeReq('POST', JSON.stringify({ range: '7d' })))
    expect(res.status).toBe(200)
    const body = JSON.parse(res.body)
    expect(body.ok).toBe(true)
    expect(body.value.totals.requests).toBe(0)
  })
  it('defaults the range to today when omitted', async () => {
    const seen: Range[] = []
    const h = routeSummary(
      routes({
        summary: async (range: Range) => {
          seen.push(range)
          return summary()
        },
      }),
    )
    await call(h, fakeReq('POST', '{}'))
    expect(seen).toEqual(['today'])
  })
  it('rejects an invalid range as bad-request', async () => {
    const h = routeSummary(routes())
    const res = await call(h, fakeReq('POST', JSON.stringify({ range: 'bogus' })))
    const body = JSON.parse(res.body)
    expect(body.ok).toBe(false)
    expect(body.error.code).toBe('bad-request')
  })
  it('rejects non-JSON bodies', async () => {
    const h = routeSummary(routes())
    const res = await call(h, fakeReq('POST', 'not json'))
    const body = JSON.parse(res.body)
    expect(body.ok).toBe(false)
    expect(body.error.code).toBe('bad-request')
  })
  it('answers 405 for non-POST methods', async () => {
    const h = routeSummary(routes())
    const res = await call(h, fakeReq('GET'))
    expect(res.status).toBe(405)
  })
  it('wraps service failures in an ok:false envelope (not a crash)', async () => {
    const h = routeSummary(
      routes({
        summary: async () => {
          throw new Error('boom')
        },
      }),
    )
    const res = await call(h, fakeReq('POST', JSON.stringify({ range: 'today' })))
    expect(res.status).toBe(200)
    const body = JSON.parse(res.body)
    expect(body.ok).toBe(false)
    expect(body.error.code).toBe('internal')
    expect(body.error.message).toContain('boom')
  })
})

describe('routeConfig', () => {
  it('serves the current config on GET', async () => {
    const h = routeConfig(routes())
    const res = await call(h, fakeReq('GET'))
    const body = JSON.parse(res.body)
    expect(body.ok).toBe(true)
    expect(body.value).toEqual(DEFAULT_CONFIG)
  })
  it('normalizes and persists a PUT', async () => {
    const saved: unknown[] = []
    const h = routeConfig(
      routes({
        setConfig: async (cfg) => {
          saved.push(cfg)
          return true
        },
      }),
    )
    // 兼容：请求体里残留的旧 peakWindows 字段被宽容读取并丢弃（不再写回）
    const res = await call(
      h,
      fakeReq('PUT', JSON.stringify({ enabled: false, peakWindows: '8-10', retentionDays: 300 })),
    )
    const body = JSON.parse(res.body)
    expect(body.ok).toBe(true)
    expect(body.value.enabled).toBe(false)
    expect('peakWindows' in body.value).toBe(false)
    expect(body.value.retentionDays).toBe(300)
    expect(saved).toHaveLength(1)
    expect((saved[0] as { retentionDays: number }).retentionDays).toBe(300)
  })
  it('clamps out-of-range fields via normalization', async () => {
    const h = routeConfig(routes())
    const res = await call(h, fakeReq('POST', JSON.stringify({ retentionDays: 99999 })))
    const body = JSON.parse(res.body)
    expect(body.value.retentionDays).toBe(0)
  })
  it('reports a failed persist as ok:false internal', async () => {
    const h = routeConfig(routes({ setConfig: async () => false }))
    const res = await call(h, fakeReq('PUT', JSON.stringify({})))
    const body = JSON.parse(res.body)
    expect(body.ok).toBe(false)
    expect(body.error.code).toBe('internal')
  })
  it('merges a partial PUT with the current config (preserves other fields)', async () => {
    const saved: unknown[] = []
    const h = routeConfig(
      routes({
        getConfig: () => ({ ...DEFAULT_CONFIG, enabled: false }),
        setConfig: async (cfg) => {
          saved.push(cfg)
          return true
        },
      }),
    )
    const res = await call(
      h,
      fakeReq('PUT', JSON.stringify({ ui: { metric: 'tokens', unit: 'cn', chart: 'line' } })),
    )
    const body = JSON.parse(res.body)
    expect(body.ok).toBe(true)
    expect(body.value.enabled).toBe(false) // 部分写不覆盖其他字段
    expect(body.value.ui).toEqual({
      metric: 'tokens',
      unit: 'cn',
      chart: 'line',
      priceView: 'lines',
    })
    expect((saved[0] as { enabled: boolean }).enabled).toBe(false)
  })
  it('full PUT still replaces the written fields', async () => {
    const h = routeConfig(
      routes({
        getConfig: () => ({ ...DEFAULT_CONFIG, enabled: false }),
      }),
    )
    const res = await call(h, fakeReq('PUT', JSON.stringify({ enabled: true, refreshSeconds: 30 })))
    const body = JSON.parse(res.body)
    expect(body.value.enabled).toBe(true)
    expect(body.value.refreshSeconds).toBe(30)
  })
})

describe('routeSyncPrices', () => {
  const okOutcome: SyncPriceOutcome = {
    ok: true,
    value: {
      prices: [
        { provider: '', model: 'glm-4.5', days: 'daily', hours: '', hit: 1, miss: 2, out: 3 },
      ],
      sources: [{ url: 'https://example.com/a', title: '官方定价' }],
    },
  }
  it('POSTs to the sync pipeline and returns the envelope', async () => {
    const seen: Array<{ models?: string[] }> = []
    const h = routeSyncPrices(
      routes({
        syncPrices: async (req) => {
          seen.push(req)
          return okOutcome
        },
      }),
    )
    const res = await call(h, fakeReq('POST', JSON.stringify({ models: ['glm-4.5'] })))
    expect(res.status).toBe(200)
    const body = JSON.parse(res.body)
    expect(body).toEqual(okOutcome)
    expect(seen[0].models).toEqual(['glm-4.5'])
  })
  it('omits models when absent (host collects defaults)', async () => {
    const seen: Array<{ models?: string[] }> = []
    const h = routeSyncPrices(
      routes({
        syncPrices: async (req) => {
          seen.push(req)
          return okOutcome
        },
      }),
    )
    await call(h, fakeReq('POST', '{}'))
    expect(seen[0].models).toBeUndefined()
  })
  it('returns internal error envelope when the sync service is missing', async () => {
    const h = routeSyncPrices(routes())
    const res = await call(h, fakeReq('POST', '{}'))
    const body = JSON.parse(res.body)
    expect(body.ok).toBe(false)
    expect(body.error.code).toBe('internal')
  })
  it('wraps pipeline exceptions in an internal envelope', async () => {
    const h = routeSyncPrices(
      routes({
        syncPrices: async () => {
          throw new Error('boom')
        },
      }),
    )
    const res = await call(h, fakeReq('POST', '{}'))
    const body = JSON.parse(res.body)
    expect(body.ok).toBe(false)
    expect(body.error.code).toBe('internal')
    expect(body.error.message).toContain('boom')
  })
  it('answers 405 for non-POST methods', async () => {
    const h = routeSyncPrices(routes({ syncPrices: async () => okOutcome }))
    const res = await call(h, fakeReq('GET'))
    expect(res.status).toBe(405)
  })
})

describe('routeCatalog', () => {
  it('GET /usage-stats/catalog 返回目录包络', async () => {
    const catalog = {
      providers: [{ id: 'uino', name: 'UINO', models: [{ id: 'gpt-5.6-terra', name: 'Terra' }] }],
    }
    const h = routeCatalog(routes({ catalog: async () => catalog }))
    const res = await call(h, fakeReq('GET'))
    expect(res.status).toBe(200)
    expect(JSON.parse(res.body)).toEqual({ ok: true, value: catalog })
  })
  it('非 GET 方法返回 405', async () => {
    const h = routeCatalog(routes({ catalog: async () => ({ providers: [] }) }))
    const res = await call(h, fakeReq('POST'))
    expect(res.status).toBe(405)
  })
  it('catalog 抛错时回错误包络', async () => {
    const h = routeCatalog(
      routes({
        catalog: async () => {
          throw new Error('boom')
        },
      }),
    )
    const res = await call(h, fakeReq('GET'))
    expect(JSON.parse(res.body)).toMatchObject({ ok: false, error: { code: 'internal' } })
  })
})

const statusPayload = (over: Record<string, unknown> = {}) => ({
  available: true,
  backend: 'files',
  degraded: false,
  progress: { phase: 'done', indexed: 2 },
  failedSessions: 2,
  unknownGenerations: 0,
  badFrames: 0,
  suspectSessions: 0,
  ...over,
})

describe('routeStatus', () => {
  it('GET 返回进度与降级标志（spec §11：降级必须可见）', async () => {
    const h = routeStatus({ status: () => statusPayload({ degraded: true }) })
    const res = await call(h, fakeReq('GET'))
    expect(res.status).toBe(200)
    const body = JSON.parse(res.body)
    expect(body.ok).toBe(true)
    expect(body.value.degraded).toBe(true)
    expect(body.value.failedSessions).toBe(2)
    expect(body.value.progress.phase).toBe('done')
  })

  it('非 GET ⇒ 405', async () => {
    const h = routeStatus({ status: () => statusPayload() })
    const res = await call(h, fakeReq('POST'))
    expect(res.status).toBe(405)
  })

  it('status 抛错 ⇒ internal 信封', async () => {
    const h = routeStatus({
      status: () => {
        throw new Error('boom')
      },
    })
    const res = await call(h, fakeReq('GET'))
    expect(JSON.parse(res.body)).toMatchObject({ ok: false, error: { code: 'internal' } })
  })
})

describe('routeSessionDetail', () => {
  function withUrl(url: string) {
    const req = fakeReq('GET')
    ;(req as { url?: string }).url = url
    return req
  }

  it('无 id ⇒ 400', async () => {
    const h = routeSessionDetail({ detail: async () => null })
    const res = await call(h, fakeReq('GET'))
    expect(res.status).toBe(400)
    expect(JSON.parse(res.body).error.code).toBe('bad-request')
  })

  it('未知 id ⇒ 空 rows 而不是 500', async () => {
    const h = routeSessionDetail({ detail: async () => null })
    const res = await call(h, withUrl('/usage-stats/session-detail?id=nope'))
    expect(res.status).toBe(200)
    expect(JSON.parse(res.body).value).toEqual({ id: 'nope', meta: null, rows: [], total: 0 })
  })

  it('limit 被夹到上限', async () => {
    const seen: number[] = []
    const h = routeSessionDetail({
      detail: async (_id, limit) => {
        seen.push(limit)
        return null
      },
    })
    await call(h, withUrl('/usage-stats/session-detail?id=a&limit=99999'))
    expect(seen[0]).toBe(SESSION_DETAIL_MAX_ROWS)
  })

  it('命中时返回 meta 与 rows', async () => {
    const h = routeSessionDetail({
      detail: async (id) => ({ id, meta: { cwd: '/p' }, rows: [{ input: 1 }], total: 1 }),
    })
    const res = await call(h, withUrl('/usage-stats/session-detail?id=a'))
    const body = JSON.parse(res.body)
    expect(body.value.meta.cwd).toBe('/p')
    expect(body.value.rows).toHaveLength(1)
  })

  it('detail 抛错 ⇒ internal 信封', async () => {
    const h = routeSessionDetail({
      detail: async () => {
        throw new Error('boom')
      },
    })
    const res = await call(h, withUrl('/usage-stats/session-detail?id=a'))
    expect(JSON.parse(res.body)).toMatchObject({ ok: false, error: { code: 'internal' } })
  })
})
