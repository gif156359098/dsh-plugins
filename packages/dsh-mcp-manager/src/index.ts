import { Context } from '@deepseek-ai/cordis'
import { routeEntry, routeList, routeTest } from './routes.js'
import type { McpRoutes } from './routes.js'
import { createRuntime } from './runtime.js'

export const name = 'dsh-mcp-manager'

// 0.1.7-alpha.1：官方 settings 服务重写（SettingsProvider → SettingsForms），
// installSection 删除、settings namespace 改为 profile 条目 id。本插件配置自管
// （cordis.patch.yml 里的 MCP 条目 + /mcp-manager/* 路由），没有 settings schema，
// 故这里既无 NS 也无 Config —— 旧版注册空 schema 只为让设置系统 serve 该 namespace，
// 0.1.7 已不需要：插件页的配置区完全由 plugins.bundle.config 槽位注册驱动。

/** Minimal webServer service shape (dsh-host-webserver). */
export interface WebServerLike {
  register(route: {
    kind: 'exact'
    path: string
    handler: (req: never, res: never) => void
  }): () => void
}

/** Minimal loader service shape (cordis-plugin-loader). */
export interface LoaderLike {
  await(): Promise<unknown>
}

/**
 * 路由注册胶水（同 dsh-turn-status）：插件 apply 并行执行，webServer 服务可能
 * 晚于 apply 注册。`ensure` 在 webServer 就绪时立即注册，否则在 loader 结算后
 * 重试；始终不可用时触发 onMissing。
 */
export function createRouteRegistrar(get: (name: string) => unknown) {
  let registered = false

  const register = (): boolean => {
    if (registered) return true
    const webServer = get('webServer') as WebServerLike | undefined
    if (webServer === undefined || typeof webServer.register !== 'function') return false
    const runtime = get('mcpManagerRuntime') as { routes: McpRoutes } | undefined
    if (runtime === undefined) return false
    // DELETE 与 PUT 共用 /mcp-manager/entry（query 区分），唯一 path 3 条
    webServer.register({
      kind: 'exact',
      path: '/mcp-manager/list',
      handler: routeList(runtime.routes) as never,
    })
    webServer.register({
      kind: 'exact',
      path: '/mcp-manager/entry',
      handler: routeEntry(runtime.routes) as never,
    })
    webServer.register({
      kind: 'exact',
      path: '/mcp-manager/test',
      handler: routeTest(runtime.routes) as never,
    })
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
        () => {}, // 兄弟插件失败不代表 webServer 缺失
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
    console.warn('[dsh-mcp-manager] webServer service missing — routes not registered')
  })
}
