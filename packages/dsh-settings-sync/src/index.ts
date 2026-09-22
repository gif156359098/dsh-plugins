import { Context } from '@deepseek-ai/cordis'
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

// 0.1.7-alpha.1：官方 settings 服务重写后不再有 installSection，settings namespace
// 也改为 profile 条目 id。本插件配置自管（插件数据目录 config.json + /settings-sync/*
// 路由），没有 settings schema，故这里既无 NS 也无 Config —— 旧版那个空 schema 只为让
// 设置系统 serve 该 namespace，0.1.7 已不需要（插件页配置区由槽位注册驱动）。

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

export function apply(ctx: Context): void {
  const runtime = createRuntime(ctx)
  runtime.registrar.ensure(() => {
    console.warn('[dsh-settings-sync] webServer service missing — routes not registered')
  })
}
