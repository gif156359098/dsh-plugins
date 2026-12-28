import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { IncomingMessage, ServerResponse } from 'node:http'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { WebFetchProvider, WebSearchProvider } from '@deepseek-ai/dsh-web'
import { apply, type WebSearchConfig } from '../src/index.js'

interface RegisteredRoute {
  kind: 'exact'
  path: string
  handler: (req: IncomingMessage, res: ServerResponse) => void
}

function createFakeContext() {
  const searchProviders: WebSearchProvider[] = []
  const fetchProviders: WebFetchProvider[] = []
  const routes: RegisteredRoute[] = []
  const disposed: string[] = []
  const cleanups: Array<() => void> = []
  const ctx = {
    web: {
      registerSearchProvider: (provider: WebSearchProvider) => {
        searchProviders.push(provider)
        return () => {}
      },
      registerFetchProvider: (provider: WebFetchProvider) => {
        fetchProviders.push(provider)
        return () => {}
      },
    },
    effect: (callback: () => () => void) => {
      cleanups.push(callback())
    },
    get: (name: string) => {
      if (name !== 'webServer') return undefined
      return {
        register: (route: RegisteredRoute) => {
          routes.push(route)
          return () => void disposed.push(route.path)
        },
      }
    },
  }
  return { ctx, searchProviders, fetchProviders, routes, disposed, cleanups }
}

function fakeRes(): { res: ServerResponse; read: () => { status: number; body: unknown } } {
  let status = 200
  let body = ''
  const res = {
    writeHead: (code: number) => {
      status = code
    },
    end: (chunk?: string) => {
      body = chunk ?? ''
    },
  } as unknown as ServerResponse
  return { res, read: () => ({ status, body: JSON.parse(body) as unknown }) }
}

const tempDirs: string[] = []
const originalDshHome = process.env.DSH_HOME

function useTempHome(): void {
  const dir = mkdtempSync(join(tmpdir(), 'dsh-web-search-test-'))
  tempDirs.push(dir)
  process.env.DSH_HOME = dir
}

afterEach(() => {
  for (const dir of tempDirs.splice(0)) rmSync(dir, { recursive: true, force: true })
  if (originalDshHome === undefined) delete process.env.DSH_HOME
  else process.env.DSH_HOME = originalDshHome
})

function plainConfig(overrides: Record<string, unknown> = {}): WebSearchConfig {
  return { enabled: true, ...overrides } as unknown as WebSearchConfig
}

describe('dsh-web-search host plugin', () => {
  it('注册 search/fetch provider，默认免 Key 后端可用', async () => {
    useTempHome()
    const fake = createFakeContext()
    apply(fake.ctx as never, plainConfig())
    expect(fake.searchProviders).toHaveLength(1)
    expect(fake.fetchProviders).toHaveLength(1)
    const search = fake.searchProviders[0]
    const fetch = fake.fetchProviders[0]
    expect(search.id).toBe('dsh-web-search')
    expect(fetch.id).toBe('dsh-web-search')
    const description = search.description
    expect(description).toBeTruthy()
    expect(typeof description === 'string' ? description : JSON.stringify(description)).toContain(
      'Exa',
    )
    expect(search.available()).toBe(true)
    expect(fetch.available()).toBe(true)
    await expect(search.ready?.('deepseek-official')).resolves.toBe(true)
  })

  it('插件停用时两个 provider 都不可用', () => {
    useTempHome()
    const fake = createFakeContext()
    apply(fake.ctx as never, plainConfig({ enabled: false }))
    expect(fake.searchProviders[0].available()).toBe(false)
    expect(fake.fetchProviders[0].available()).toBe(false)
  })

  it('注册状态路由且随 effect 清理注销', () => {
    useTempHome()
    const fake = createFakeContext()
    apply(fake.ctx as never, plainConfig())
    expect(fake.routes.map((r) => r.path)).toEqual(['/web-search/status', '/web-search/refresh'])
    const statusRoute = fake.routes[0]
    const out = fakeRes()
    statusRoute.handler({ method: 'GET' } as IncomingMessage, out.res)
    const read = out.read()
    expect(read.status).toBe(200)
    expect(read.body).toMatchObject({
      ok: true,
      value: { providerId: 'dsh-web-search', enabled: true },
    })

    const wrong = fakeRes()
    statusRoute.handler({ method: 'POST' } as IncomingMessage, wrong.res)
    expect(wrong.read().status).toBe(405)

    for (const cleanup of fake.cleanups) cleanup()
    expect(fake.disposed).toEqual(['/web-search/status', '/web-search/refresh'])
  })

  it('webServer 缺失时不抛错', () => {
    useTempHome()
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    const fake = createFakeContext()
    const ctx = { ...fake.ctx, get: () => undefined }
    expect(() => apply(ctx as never, plainConfig())).not.toThrow()
    warn.mockRestore()
  })
})
