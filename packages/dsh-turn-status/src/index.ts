import { Context } from '@deepseek-ai/cordis'
import z from '@deepseek-ai/schemastery'
import type {} from '@deepseek-ai/dsh-settings'
import { routeGenerate } from './generate.js'
import { createGenerateRoutes } from './wiring.js'

export const name = 'dsh-turn-status'

/** Settings namespace for the playful turn-status phrases. */
export const NS = 'turn-status'

/** Composition schema: `enabled` master switch, `phrases` user list (empty = built-ins),
 * `refreshInterval` mid-turn refresh cadence in seconds (0 = turn-start only). */
export const Config = z.object({
  enabled: z.boolean().default(true),
  phrases: z.array(z.string()).default([]),
  refreshInterval: z.natural().max(3600).default(30),
})

/**
 * Resolved config shape (schema output type).
 * NOTE: schemastery 3.18.1 exposes no `z.infer` (TS2702), so this mirrors
 * dsh-at-file's AtFileConfig: a structural interface kept in sync with
 * `Config`.
 */
export interface TurnStatusConfig {
  enabled: boolean
  phrases: string[]
  refreshInterval: number
}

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
export function createRouteRegistrar(get: (name: string) => unknown) {
  let registered = false

  const register = (): boolean => {
    if (registered) return true
    const webServer = get('webServer') as WebServerLike | undefined
    if (webServer === undefined || typeof webServer.register !== 'function') return false
    webServer.register({
      kind: 'exact',
      path: '/turn-status/generate',
      handler: routeGenerate(createGenerateRoutes(get)) as never,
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
        () => {}, // a failed sibling plugin is not evidence webServer is missing
      )
    } else {
      onMissing()
    }
  }

  return { register, ensure }
}

export function apply(ctx: Context, config: TurnStatusConfig): void {
  // Canonical optional-settings wiring (same as dsh-at-file): register the
  // namespace with the composition entry as base; the client reads the
  // resolved section through its own settingsScope bind. The host has no
  // server-side behavior, so the source sink and change hook are no-ops.
  // ctx.inject: settings 是异步可用的 service（官方 dsh-settings 的提供者
  // 需要先加载文档），直接 ctx.settings 访问会因未声明 inject 报错；
  // 回调在 settings 可用后执行，加载时序无关。
  ctx.inject(['settings'], (settingsCtx) => {
    settingsCtx.settings.installSection(ctx, NS, Config, config, {
      setSource: () => {},
      onChange: () => {},
    })
  })

  // Official extension point (dsh-host-webserver): exact route serving the
  // AI-generated-phrases endpoint. Registration is deferred until the
  // webServer service exists (see createRouteRegistrar) — plugin applies run
  // in parallel, so the service may register after this apply completes.
  createRouteRegistrar((name) => ctx.get(name)).ensure(() => {
    console.warn('[dsh-turn-status] webServer service missing — generate route not registered')
  })
}
