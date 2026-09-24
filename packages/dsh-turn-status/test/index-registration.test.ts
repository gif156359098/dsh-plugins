import { describe, expect, it } from 'vitest'
import { createRouteRegistrar, type EffectScope, type WebServerLike } from '../src/index.js'

/** 生产由 cordis `Context.effect` 承载；这些用例只关心注册/重试逻辑，故用直通实现。 */
const noopEffect: EffectScope = (callback) => void callback()

function fakeWebServer(): WebServerLike & {
  calls: Array<{ kind: string; path: string }>
  disposed: string[]
} {
  const calls: Array<{ kind: string; path: string }> = []
  const disposed: string[] = []
  return {
    calls,
    disposed,
    register: (route) => {
      calls.push(route)
      return () => void disposed.push(route.path)
    },
  }
}

const settle = () => new Promise<void>((resolve) => setTimeout(resolve, 0))

describe('createRouteRegistrar', () => {
  it('webServer 已就绪 → 立即注册一次（幂等）', () => {
    const web = fakeWebServer()
    const get = (name: string) => (name === 'webServer' ? web : undefined)
    const registrar = createRouteRegistrar(get, noopEffect)
    expect(registrar.register()).toBe(true)
    expect(registrar.register()).toBe(true) // 幂等：不重复注册
    expect(web.calls).toHaveLength(1)
    expect(web.calls[0].kind).toBe('exact')
    expect(web.calls[0].path).toBe('/turn-status/generate')
  })

  it('webServer 缺失且无 loader 服务 → ensure 立即触发 onMissing', () => {
    const get = () => undefined
    const registrar = createRouteRegistrar(get, noopEffect)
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
    const registrar = createRouteRegistrar(get, noopEffect)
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
    const registrar = createRouteRegistrar(get, noopEffect)
    const missing: string[] = []
    registrar.ensure(() => {
      missing.push('x')
    })
    await settle()
    expect(missing).toHaveLength(0)
  })
})

// 2026-09-24 真机事故：profile 产物一被替换就热重载，旧 fiber 卸载时路由没被撤销
// （register 的返回值被丢掉），新 fiber 注册同一路径撞 `webserver: duplicate exact route
// "/turn-status/generate"` ⇒ 该 entry 激活失败。修法 = 注册挂到 fiber 的 effect scope 上
// （官方 dsh-client-hmr / dsh-host-open-in-app 同构），这条钉住它。
describe('路由注销挂在 effect scope 上', () => {
  it('scope 清理被执行时，register 返回的注销函数被调用', () => {
    const web = fakeWebServer()
    const cleanups: Array<() => void> = []
    const scope: EffectScope = (callback) => {
      cleanups.push(callback())
    }
    const get = (name: string) => (name === 'webServer' ? web : undefined)
    const registrar = createRouteRegistrar(get, scope)
    expect(registrar.register()).toBe(true)
    expect(cleanups).toHaveLength(1)
    expect(web.disposed).toEqual([])
    for (const cleanup of cleanups) cleanup()
    expect(web.disposed).toEqual(['/turn-status/generate'])
  })
})
