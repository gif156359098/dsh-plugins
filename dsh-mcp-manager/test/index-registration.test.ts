import { describe, expect, it } from 'vitest'
import { createRouteRegistrar, type WebServerLike } from '../src/index.js'
import type { McpRoutes } from '../src/routes.js'

function fakeWebServer(): WebServerLike & { calls: Array<{ kind: string; path: string }> } {
  const calls: Array<{ kind: string; path: string }> = []
  return {
    calls,
    register: (route) => {
      calls.push(route)
      return () => {}
    },
  }
}

function fakeRoutes(): McpRoutes {
  return {
    list: async () => ({ managed: [], external: [], statuses: {}, fileOk: true }),
    saveEntry: async () => ({ ok: true }),
    deleteEntry: async () => ({ ok: true }),
    adopt: async () => ({ ok: true }),
    test: async () => ({ ok: true }),
  }
}

const settle = () => new Promise<void>((resolve) => setTimeout(resolve, 0))

describe('createRouteRegistrar', () => {
  it('webServer 已就绪 → 注册全部 4 条 /mcp-manager/* 路由（幂等）', () => {
    const web = fakeWebServer()
    const get = (name: string) => {
      if (name === 'webServer') return web
      if (name === 'mcpManagerRuntime') return { routes: fakeRoutes() }
      return undefined
    }
    const registrar = createRouteRegistrar(get)
    expect(registrar.register()).toBe(true)
    expect(registrar.register()).toBe(true) // 幂等：不重复注册
    expect(web.calls).toHaveLength(4)
    expect(web.calls.every((c) => c.kind === 'exact')).toBe(true)
    // DELETE 与 PUT 共用 /mcp-manager/entry（query 区分），唯一 path 为 4 条
    expect(web.calls.map((c) => c.path).sort()).toEqual([
      '/mcp-manager/adopt',
      '/mcp-manager/entry',
      '/mcp-manager/list',
      '/mcp-manager/test',
    ])
  })

  it('webServer 缺失且无 loader 服务 → ensure 立即触发 onMissing', () => {
    const get = () => undefined
    const registrar = createRouteRegistrar(get)
    const missing: string[] = []
    registrar.ensure(() => {
      missing.push('x')
    })
    expect(missing).toHaveLength(1)
  })

  it('webServer 延迟注册 → loader.await 结算后再注册，不提前误报', async () => {
    let web: WebServerLike | undefined = undefined
    let resolveAwait: (() => void) | undefined
    const loader = {
      await: () =>
        new Promise<void>((r) => {
          resolveAwait = r
        }),
    }
    const get = (name: string) => {
      if (name === 'webServer') return web
      if (name === 'loader') return loader
      if (name === 'mcpManagerRuntime') return { routes: fakeRoutes() }
      return undefined
    }
    const registrar = createRouteRegistrar(get)
    const missing: string[] = []
    registrar.ensure(() => {
      missing.push('x')
    })
    expect(missing).toHaveLength(0) // 延迟期间不误报
    web = fakeWebServer()
    resolveAwait!()
    await settle()
    expect(missing).toHaveLength(0)
    expect((web as unknown as { calls: unknown[] }).calls).toHaveLength(4)
  })

  it('loader.await 拒绝 → 不崩溃、不误报', async () => {
    const loader = { await: () => Promise.reject(new Error('boom')) }
    const get = (name: string) => {
      if (name === 'loader') return loader
      if (name === 'mcpManagerRuntime') return { routes: fakeRoutes() }
      return undefined
    }
    const registrar = createRouteRegistrar(get)
    const missing: string[] = []
    registrar.ensure(() => {
      missing.push('x')
    })
    await settle()
    expect(missing).toHaveLength(0)
  })
})
