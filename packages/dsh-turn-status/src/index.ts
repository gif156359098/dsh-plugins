import { Context } from '@deepseek-ai/cordis'
import z from '@deepseek-ai/schemastery'
import { routeGenerate } from './generate.js'
import { createGenerateRoutes } from './wiring.js'
import { markVolatile } from './volatile-field.js'

export const name = 'dsh-turn-status'

/**
 * 0.1.7-alpha.1 起 settings namespace = **profile 插件条目 id**（官方 dsh-settings 源码：
 * `ns: entry.options.id`），不再由插件自报，故此处没有 `NS` 常量——它就是本包
 * `cordis.patch.yml` 的行 id `dsh-turn-status`。客户端 `ctx.configForms.get()` 用的也是它
 * （见 src/client/settings-namespace.ts，那里有一条测试断言它与 cordis.patch.yml 一致）。
 */

/**
 * Composition schema: `enabled` master switch, `phrases` user list (empty = built-ins),
 * `refreshInterval` mid-turn refresh cadence in seconds (0 = turn-start only).
 *
 * 字段一律标 volatile：0.1.7 官方设置只收集带该标记的字段（dsh-settings 的
 * volatileForm 在没有任何 volatile 字段时整条丢弃 ⇒ 前端只会看到「不可配置」占位）。
 * 本插件 host 侧不读配置（显示由 client 半直接读设置快照），故不需要 Volatile 类型。
 *
 * 标记走 markVolatile 而不是裸 `.volatile()`：宿主 schemastery < 3.18.3 没有该方法，
 * 裸调用会在**模块顶层**抛错，把整个插件炸成 "failed to import"（见 volatile-field.ts，
 * 2026-09-23 就是这么两个插件一起消失的）。
 */
export const Config = z.object({
  enabled: markVolatile(z.boolean().default(true)),
  phrases: markVolatile(z.array(z.string()).default([])),
  refreshInterval: markVolatile(z.natural().max(3600).default(30)),
})

/** Minimal webServer service shape (dsh-host-webserver). */
export interface WebServerLike {
  register(route: {
    kind: 'exact'
    path: string
    handler: (req: never, res: never) => void
  }): () => void
}

/**
 * 把注销函数挂到当前 fiber 的 effect scope（cordis `Context.effect` 的窄化）。
 * 官方所有注册点都是 `ctx.effect(() => ctx.webServer.register({…}), '<label>')`：
 * register 返回的是注销函数，**不接住它**，fiber 卸载（profile 产物一换就热重载）时
 * 路由不会撤销，新 fiber 再注册同一路径即 `webserver: duplicate exact route "…"`
 * ⇒ 该 entry 激活失败，旧路由却留在进程里成僵尸（2026-09-24 真机事故）。
 */
export type EffectScope = (callback: () => () => void, label?: string) => unknown

/** Minimal loader service shape (cordis-plugin-loader). */
export interface LoaderLike {
  await(): Promise<unknown>
}

/**
 * Route-registration glue for the /turn-status/generate endpoint.
 *
 * Plugin applies run in parallel (the loader creates entries via
 * Promise.allSettled), so the webServer service may not be registered yet
 * when this sync apply runs — dsh-usage-stats only observes it because its
 * async apply yields on file reads first. `ensure` therefore registers
 * immediately when possible and re-checks after the loader settles
 * (mirroring dsh-web-app's URL-print pattern); `onMissing` fires only when
 * webServer never becomes available.
 */
export function createRouteRegistrar(get: (name: string) => unknown, effect: EffectScope) {
  let registered = false

  const register = (): boolean => {
    if (registered) return true
    const webServer = get('webServer') as WebServerLike | undefined
    if (webServer === undefined || typeof webServer.register !== 'function') return false
    effect(
      () =>
        webServer.register({
          kind: 'exact',
          path: '/turn-status/generate',
          handler: routeGenerate(createGenerateRoutes(get)) as never,
        }),
      'dsh-turn-status: /turn-status/generate',
    )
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
        () => {}, // a failed sibling plugin is not evidence webServer is missing
      )
    } else {
      onMissing()
    }
  }

  return { register, ensure }
}

export function apply(ctx: Context): void {
  // 0.1.7-alpha.1：官方 settings 服务整体重写（SettingsProvider → SettingsForms），
  // `installSection`/`SettingsScope` 全部删除，schema 改由 Loader 从本模块导出的
  // `Config` 自动收集 ⇒ host 侧不再需要任何注册代码（旧版那段
  // ctx.inject(['settings'], …installSection…) 已整块删除）。客户端照常读得到设置。

  // Official extension point (dsh-host-webserver): exact route serving the
  // AI-generated-phrases endpoint. Registration is deferred until the
  // webServer service exists (see createRouteRegistrar) — plugin applies run
  // in parallel, so the service may register after this apply completes.
  createRouteRegistrar(
    (name) => ctx.get(name),
    (callback, label) => ctx.effect(callback, label),
  ).ensure(() => {
    console.warn('[dsh-turn-status] webServer service missing — generate route not registered')
  })
}
