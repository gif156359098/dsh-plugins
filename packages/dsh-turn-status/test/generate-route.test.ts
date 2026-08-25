import { EventEmitter } from 'node:events'
import type { IncomingMessage, ServerResponse } from 'node:http'
import { describe, expect, it } from 'vitest'
import { routeGenerate, type GenerateOutcome, type GenerateRoutes } from '../src/generate.js'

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
  ;(req as { url?: string }).url = '/turn-status/generate'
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

async function call(
  handler: (req: IncomingMessage, res: ServerResponse) => void,
  req: IncomingMessage,
) {
  const res = new FakeRes()
  await handler(req, res as unknown as ServerResponse)
  return res
}

const ok: GenerateOutcome = { ok: true, value: { phrases: ['摸鱼'], sources: [] } }
const routes = (over: Partial<GenerateRoutes> = {}): GenerateRoutes => ({
  generate: async () => ok,
  ...over,
})

describe('routeGenerate', () => {
  it('POST 合法 body → 200 信封透传', async () => {
    const h = routeGenerate(routes())
    const res = await call(h, fakeReq('POST', JSON.stringify({ locale: 'zh', count: 12 })))
    expect(res.status).toBe(200)
    expect(JSON.parse(res.body)).toEqual(ok)
  })
  it('count 缺省时透传 undefined（管线内部取默认 12）', async () => {
    const seen: unknown[] = []
    const h = routeGenerate(
      routes({
        generate: async (req) => {
          seen.push(req)
          return ok
        },
      }),
    )
    await call(h, fakeReq('POST', JSON.stringify({ locale: 'en' })))
    expect(seen[0]).toEqual({ locale: 'en', count: undefined })
  })
  it('locale 非法 → bad-request 信封', async () => {
    const h = routeGenerate(routes())
    const res = await call(h, fakeReq('POST', JSON.stringify({ locale: 'fr' })))
    const body = JSON.parse(res.body)
    expect(body.ok).toBe(false)
    expect(body.error.code).toBe('bad-request')
  })
  it('count 非数字 → bad-request 信封', async () => {
    const h = routeGenerate(routes())
    const res = await call(h, fakeReq('POST', JSON.stringify({ locale: 'zh', count: '12' })))
    expect(JSON.parse(res.body).error.code).toBe('bad-request')
  })
  it('body 非法 JSON → bad-request 信封', async () => {
    const h = routeGenerate(routes())
    const res = await call(h, fakeReq('POST', '{oops'))
    expect(JSON.parse(res.body).error.code).toBe('bad-request')
  })
  it('body 为 JSON null → bad-request 信封（不崩溃）', async () => {
    const h = routeGenerate(routes())
    const res = await call(h, fakeReq('POST', 'null'))
    expect(JSON.parse(res.body).error.code).toBe('bad-request')
  })
  it('非 POST → 405', async () => {
    const h = routeGenerate(routes())
    const res = await call(h, fakeReq('GET'))
    expect(res.status).toBe(405)
  })
  it('管线返回业务错误 → 200 + 错误信封', async () => {
    const h = routeGenerate(
      routes({
        generate: async () => ({ ok: false, error: { code: 'search-failed', message: 'x' } }),
      }),
    )
    const res = await call(h, fakeReq('POST', JSON.stringify({ locale: 'zh' })))
    expect(res.status).toBe(200)
    expect(JSON.parse(res.body).error.code).toBe('search-failed')
  })
  it('管线抛异常 → 200 + internal 错误信封（兜底）', async () => {
    const boom = new Error('boom')
    const h = routeGenerate(
      routes({
        generate: async () => {
          throw boom
        },
      }),
    )
    const res = await call(h, fakeReq('POST', JSON.stringify({ locale: 'zh' })))
    expect(res.status).toBe(200)
    expect(JSON.parse(res.body)).toEqual({
      ok: false,
      error: { code: 'internal', message: 'boom' },
    })
  })
})
