import type { Context } from '@deepseek-ai/cordis'
import { join } from 'node:path'
import { resolveDshHome } from '@deepseek-ai/dsh-home-paths'
import type {} from '@deepseek-ai/dsh-web'
import { Config, PROVIDER_ID, readConfig, type WebSearchConfig } from './config.js'
import { WebSearchRouter } from './router.js'
import { registerWebSearchRoutes, type RouteWebServer } from './routes.js'
import { StateStore } from './state.js'

export const name = 'dsh-web-search'
export { Config }
export type { WebSearchConfig }

/** Cordis 服务注入：等官方 ctx.web 就绪后再注册 provider。 */
export const inject = ['web']

interface LoaderLike {
  await(): Promise<unknown>
}

const DESCRIPTION = {
  en: 'Routes search and fetch across free-tier search backends (Exa, Tavily, TinyFish, Jina, Firecrawl, Brave) with quota tracking and automatic failover.',
  zh: '在多个免费额度的搜索后端（Exa、Tavily、TinyFish、Jina、Firecrawl、Brave）之间自动路由，跟踪额度并在失败时自动切换。',
}

export function apply(ctx: Context, config: WebSearchConfig): void {
  const statePath = join(resolveDshHome(), 'plugins', 'dsh-web-search', 'state.json')
  const stateStore = new StateStore(statePath)
  const router = new WebSearchRouter({
    getConfig: () => readConfig(config),
    stateStore,
  })

  ctx.web.registerSearchProvider({
    id: PROVIDER_ID,
    title: 'dsh-web-search',
    description: DESCRIPTION,
    available: () => router.available('search'),
    ready: async () => router.available('search'),
    search: (request, signal) => router.search(request, signal),
  })

  ctx.web.registerFetchProvider({
    id: PROVIDER_ID,
    title: 'dsh-web-search',
    description: DESCRIPTION,
    available: () => router.available('fetch'),
    ready: async () => router.available('fetch'),
    fetch: (request, signal) => router.fetch(request, signal),
  })

  const get = (service: string): unknown => {
    try {
      return (ctx as unknown as { get(name: string): unknown }).get(service)
    } catch {
      return undefined
    }
  }

  let registered = false
  const registerRoutes = (): boolean => {
    if (registered) return true
    const webServer = get('webServer') as RouteWebServer | undefined
    if (webServer === undefined || typeof webServer.register !== 'function') return false
    registerWebSearchRoutes((callback, label) => ctx.effect(callback, label), webServer, router)
    registered = true
    return true
  }

  if (!registerRoutes()) {
    const loader = get('loader') as LoaderLike | undefined
    if (loader !== undefined && typeof loader.await === 'function') {
      void loader.await().then(
        () => {
          if (!registerRoutes()) {
            console.warn(
              '[dsh-web-search] webServer service missing — status routes not registered',
            )
          }
        },
        () => {},
      )
    } else {
      console.warn('[dsh-web-search] webServer service missing — status routes not registered')
    }
  }
}
