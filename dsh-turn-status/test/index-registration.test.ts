import { describe, expect, it } from 'vitest'
import { createRouteRegistrar, type WebServerLike } from '../src/index.js'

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

const settle = () => new Promise<void>((resolve) => setTimeout(resolve, 0))

describe('createRouteRegistrar', () => {
  it('webServer 已就绪 → 立即注册一次（幂等）', () => {
    const web = fakeWebServer()
    const get = (name: string) => (name === 'webServer' ? web : undefined)
    const registrar = createRouteRegistrar(get)
    expect(registrar.register()).toBe(true)
    expect(registrar.register()).toBe(true) // 幂等：不重复注册
    expect(web.calls).toHaveLength(1)
    expect(web.calls[0].kind).toBe('exact')
    expect(web.calls[0].path).toBe('/turn-status/generate')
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
    // eslint prefer-const 对「声明后置单次赋值」的 TS 误报，显式初始化规避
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
    expect((web as unknown as { calls: unknown[] }).calls).toHaveLength(1)
  })

  it('loader.await 拒绝 → 不崩溃、不误报', async () => {
    const loader = { await: () => Promise.reject(new Error('boom')) }
    const get = (name: string) => (name === 'loader' ? loader : undefined)
    const registrar = createRouteRegistrar(get)
    const missing: string[] = []
    registrar.ensure(() => {
      missing.push('x')
    })
    await settle()
    expect(missing).toHaveLength(0)
  })
})
