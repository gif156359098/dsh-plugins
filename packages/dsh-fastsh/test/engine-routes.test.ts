// @vitest-environment node
import { Readable } from 'node:stream'
import type { IncomingMessage, ServerResponse } from 'node:http'
import { describe, expect, it, vi } from 'vitest'
import { EngineError } from '../src/engine/errors.js'
import type { EngineManager, EngineStatus } from '../src/engine/manager.js'
import { ENGINE_ROUTES, registerEngineRoutes } from '../src/server/routes.js'

type Handler = (
  req: IncomingMessage,
  res: ServerResponse,
  peer?: { principal?: { kind?: string } },
) => void | Promise<void>
interface CapturedRoute {
  kind: string
  auth: string
  path: string
  handler: Handler
}

const OWNER = { principal: { kind: 'owner' } }
const GUEST = { principal: { kind: 'guest' } }

function mockRequest(
  method: string,
  body?: string,
  headers: Record<string, string> = {},
): IncomingMessage {
  const chunks = body === undefined ? [] : [Buffer.from(body)]
  const req = Readable.from(chunks) as unknown as IncomingMessage & {
    headers: Record<string, string>
    method: string
  }
  req.method = method
  req.headers = headers
  return req
}

function mockResponse() {
  const headers: Record<string, string> = {}
  let body = ''
  const res = {
    statusCode: 0,
    setHeader(name: string, value: string) {
      headers[name.toLowerCase()] = value
    },
    end(chunk?: string | Buffer) {
      if (chunk !== undefined) body += chunk.toString()
    },
  }
  return {
    res: res as unknown as ServerResponse,
    result(): { status: number; headers: Record<string, string>; json: unknown; text: string } {
      return {
        status: res.statusCode,
        headers,
        json: body === '' ? undefined : JSON.parse(body),
        text: body,
      }
    },
  }
}

function createHost(engine: Partial<EngineManager>) {
  const routes = new Map<string, CapturedRoute>()
  const disposers: Array<() => void> = []
  const inject = vi.fn((names: readonly string[], callback: (webCtx: unknown) => void) => {
    expect(names).toEqual(['webServer'])
    callback({
      webServer: {
        register(route: CapturedRoute) {
          routes.set(route.path, route)
          return () => {
            routes.delete(route.path)
          }
        },
      },
      effect(fn: () => unknown) {
        const dispose = fn()
        if (typeof dispose === 'function') disposers.push(dispose as () => void)
        return () => {}
      },
    })
  })
  registerEngineRoutes({ inject } as never, engine as EngineManager)
  return {
    routes,
    inject,
    dispose() {
      for (const dispose of disposers.splice(0)) dispose()
    },
  }
}

const sampleStatus = { active: { version: '2.0.3', source: 'bundled' } } as unknown as EngineStatus

describe('engine routes registration', () => {
  it('registers four exact owner-only routes through ctx.inject([webServer]) and unregisters via effect', () => {
    const host = createHost({})
    expect(host.inject).toHaveBeenCalledTimes(1)
    expect([...host.routes.keys()].sort()).toEqual(Object.values(ENGINE_ROUTES).sort())
    for (const route of host.routes.values()) {
      expect(route.kind).toBe('exact')
      expect(route.auth).toBe('required')
    }
    host.dispose()
    expect(host.routes.size).toBe(0)
  })

  it('skips registration when webServer is unavailable', () => {
    const inject = vi.fn((_names: readonly string[], callback: (webCtx: unknown) => void) => {
      callback({})
    })
    expect(() => registerEngineRoutes({ inject } as never, {} as EngineManager)).not.toThrow()
    expect(() => registerEngineRoutes({} as never, {} as EngineManager)).not.toThrow()
  })
})

describe('GET /api/dsh-fastsh/version', () => {
  it('rejects non-owner peers with 403', async () => {
    const host = createHost({ status: vi.fn(async () => sampleStatus) })
    const handler = host.routes.get(ENGINE_ROUTES.status)!.handler
    const res = mockResponse()
    await handler(mockRequest('GET'), res.res, GUEST)
    expect(res.result().status).toBe(403)
    expect(res.result().json).toMatchObject({ ok: false, error: { code: 'E_FORBIDDEN' } })
  })

  it('returns engine status for the owner and 405 for wrong methods', async () => {
    const status = vi.fn(async () => sampleStatus)
    const host = createHost({ status })
    const handler = host.routes.get(ENGINE_ROUTES.status)!.handler
    const ok = mockResponse()
    await handler(mockRequest('GET'), ok.res, OWNER)
    expect(ok.result().status).toBe(200)
    expect(ok.result().json).toEqual({ ok: true, data: sampleStatus })
    expect(ok.result().headers['content-type']).toContain('application/json')
    expect(ok.result().headers['cache-control']).toBe('no-store')

    const wrong = mockResponse()
    await handler(mockRequest('POST'), wrong.res, OWNER)
    expect(wrong.result().status).toBe(405)
    expect(wrong.result().headers.allow).toBe('GET')
  })
})

describe('POST /api/dsh-fastsh/check-update', () => {
  it('requires JSON content-type', async () => {
    const checkUpdate = vi.fn(async () => sampleStatus)
    const host = createHost({ checkUpdate })
    const handler = host.routes.get(ENGINE_ROUTES.checkUpdate)!.handler
    const res = mockResponse()
    await handler(mockRequest('POST', '{}', { 'content-type': 'text/plain' }), res.res, OWNER)
    expect(res.result().status).toBe(415)
    expect(checkUpdate).not.toHaveBeenCalled()
  })

  it('forces a refresh and returns the updated status', async () => {
    const checkUpdate = vi.fn(async () => sampleStatus)
    const host = createHost({ checkUpdate })
    const handler = host.routes.get(ENGINE_ROUTES.checkUpdate)!.handler
    const res = mockResponse()
    await handler(
      mockRequest('POST', '{}', { 'content-type': 'application/json; charset=utf-8' }),
      res.res,
      OWNER,
    )
    expect(res.result().status).toBe(200)
    expect(checkUpdate).toHaveBeenCalledWith({ force: true })
    expect(res.result().json).toEqual({ ok: true, data: sampleStatus })
  })
})

describe('POST /api/dsh-fastsh/upgrade', () => {
  it('validates body.version', async () => {
    const upgrade = vi.fn(async () => sampleStatus)
    const host = createHost({ upgrade })
    const handler = host.routes.get(ENGINE_ROUTES.upgrade)!.handler
    for (const body of ['{}', '{"version":"../evil"}', '{"version":3}', 'not json']) {
      const res = mockResponse()
      await handler(
        mockRequest('POST', body, { 'content-type': 'application/json' }),
        res.res,
        OWNER,
      )
      expect(res.result().status).toBe(400)
    }
    expect(upgrade).not.toHaveBeenCalled()
  })

  it('rejects bodies larger than 64KB with 413', async () => {
    const host = createHost({ upgrade: vi.fn(async () => sampleStatus) })
    const handler = host.routes.get(ENGINE_ROUTES.upgrade)!.handler
    const res = mockResponse()
    const big = JSON.stringify({ version: '2.0.4', pad: 'x'.repeat(70 * 1024) })
    await handler(mockRequest('POST', big, { 'content-type': 'application/json' }), res.res, OWNER)
    expect(res.result().status).toBe(413)
  })

  it('upgrades a compatible version and maps engine errors to HTTP status codes', async () => {
    const upgrade = vi.fn(async () => sampleStatus)
    const host = createHost({ upgrade })
    const handler = host.routes.get(ENGINE_ROUTES.upgrade)!.handler
    const ok = mockResponse()
    await handler(
      mockRequest('POST', '{"version":"2.0.4"}', { 'content-type': 'application/json' }),
      ok.res,
      OWNER,
    )
    expect(ok.result().status).toBe(200)
    expect(upgrade).toHaveBeenCalledWith('2.0.4')

    const cases: Array<[EngineError, number]> = [
      [new EngineError('E_BUSY', 'busy'), 409],
      [new EngineError('E_UNSUPPORTED_VERSION', 'unsupported'), 422],
      [new EngineError('E_VERIFY_FAILED', 'bad hash'), 422],
      [new EngineError('E_NOT_INSTALLED', 'missing'), 404],
      [new EngineError('E_NETWORK', 'offline'), 502],
      [new EngineError('E_INTERNAL', 'boom'), 500],
    ]
    for (const [error, expected] of cases) {
      upgrade.mockRejectedValueOnce(error)
      const res = mockResponse()
      await handler(
        mockRequest('POST', '{"version":"2.0.4"}', { 'content-type': 'application/json' }),
        res.res,
        OWNER,
      )
      expect(res.result().status).toBe(expected)
      expect(res.result().json).toMatchObject({
        ok: false,
        error: { code: error.code, message: error.message },
      })
    }
  })
})

describe('POST /api/dsh-fastsh/use', () => {
  it('validates target and calls engine.use', async () => {
    const use = vi.fn(async () => sampleStatus)
    const host = createHost({ use })
    const handler = host.routes.get(ENGINE_ROUTES.use)!.handler
    const missing = mockResponse()
    await handler(
      mockRequest('POST', '{}', { 'content-type': 'application/json' }),
      missing.res,
      OWNER,
    )
    expect(missing.result().status).toBe(400)
    const ok = mockResponse()
    await handler(
      mockRequest('POST', '{"target":" previous "}', { 'content-type': 'application/json' }),
      ok.res,
      OWNER,
    )
    expect(ok.result().status).toBe(200)
    expect(use).toHaveBeenCalledWith('previous')
    const wrong = mockResponse()
    await handler(mockRequest('GET'), wrong.res, OWNER)
    expect(wrong.result().status).toBe(405)
    expect(wrong.result().headers.allow).toBe('POST')
  })
})
