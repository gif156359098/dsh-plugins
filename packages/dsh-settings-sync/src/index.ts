import { Context } from '@deepseek-ai/cordis'
import type {} from '@deepseek-ai/dsh-settings'
import z from '@deepseek-ai/schemastery'
import {
  routeConfig,
  routeConflictsResolve,
  routeHistory,
  routeLogin,
  routeLoginStatus,
  routeLogout,
  routeRestore,
  routeStatus,
  routeSyncNow,
} from './routes.js'
import { createRuntime } from './runtime.js'

export const name = 'dsh-settings-sync'

/** Settings namespace（仅作设置页 section 就绪判定，配置自管走路由）。 */
export const NS = 'settings-sync'

export const Config = z.object({})

/** Minimal webServer service shape（dsh-host-webserver）。 */
export interface WebServerLike {
  register(route: {
    kind: 'exact'
    path: string
    handler: (req: never, res: never) => void
  }): () => void
}

/** Minimal loader service shape（cordis-plugin-loader）。 */
export interface LoaderLike {
  await(): Promise<unknown>
}

/** 路由 handler 工厂表（柯里化：SyncRoutes → Handler）。 */
const routeHandlers = {
  status: routeStatus,
  login: routeLogin,
  loginStatus: routeLoginStatus,
  logout: routeLogout,
  syncNow: routeSyncNow,
  conflictsResolve: routeConflictsResolve,
  history: routeHistory,
  restore: routeRestore,
  config: routeConfig,
}

/** 路由注册胶水（同 dsh-mcp-manager）：插件 apply 并行执行，webServer 可能晚于 apply 注册。 */
export function createRouteRegistrar(get: (name: string) => unknown) {
  let registered = false

  const register = (): boolean => {
    if (registered) return true
    const webServer = get('webServer') as WebServerLike | undefined
    if (webServer === undefined || typeof webServer.register !== 'function') return false
    const runtime = get('syncRuntime') as
      { routes: ReturnType<typeof createRuntime>['routes'] } | undefined
    if (runtime === undefined) return false
    const paths = [
      ['/dsh-settings-sync/status', 'status'],
      ['/dsh-settings-sync/login', 'login'],
      ['/dsh-settings-sync/login-status', 'loginStatus'],
      ['/dsh-settings-sync/logout', 'logout'],
      ['/dsh-settings-sync/sync-now', 'syncNow'],
      ['/dsh-settings-sync/conflicts/resolve', 'conflictsResolve'],
      ['/dsh-settings-sync/history', 'history'],
      ['/dsh-settings-sync/restore', 'restore'],
      ['/dsh-settings-sync/config', 'config'],
    ] as const
    for (const [path, key] of paths) {
      webServer.register({
        kind: 'exact',
        path,
        handler: routeHandlers[key](runtime.routes) as never,
      })
    }
    registered = true
    return true
  }

  const ensure = (onMissing: () => void): void => {
    if (register()) return
    const loader = get('loader') as LoaderLike | undefined
    if (loader !== undefined && typeof loader.await === 'function') {
      loader.await().then(
        () => {
          if (!register()) onMissing()
        },
        () => {},
      )
    } else {
      onMissing()
    }
  }

  return { register, ensure }
}

export function apply(ctx: Context, config: Record<string, never>): void {
  // ctx.inject: settings 是异步可用的 service，直接 ctx.settings 访问会因
  // 未声明 inject 报错；回调在 settings 可用后执行，加载时序无关。
  ctx.inject(['settings'], (settingsCtx) => {
    settingsCtx.settings.installSection(ctx, NS, Config, config, {
      setSource: () => {},
      onChange: () => {},
    })
  })
  const runtime = createRuntime(ctx)
  runtime.registrar.ensure(() => {
    console.warn('[dsh-settings-sync] webServer service missing — routes not registered')
  })
}
