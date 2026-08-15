import { Context } from '@deepseek-ai/cordis'
import z from '@deepseek-ai/schemastery'
import { installSettingsSection, settingsNamespace } from '@deepseek-ai/dsh-settings'
import { routeGenerate } from './generate.js'
import { createGenerateRoutes } from './wiring.js'

export const name = 'dsh-turn-status'

/** Settings namespace for the playful turn-status phrases. */
export const NS = settingsNamespace('turn-status')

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

export function apply(ctx: Context, config: TurnStatusConfig): void {
  // Canonical optional-settings wiring (same as dsh-at-file): register the
  // namespace with the composition entry as base; the client reads the
  // resolved section through its own settingsScope bind. The host has no
  // server-side behavior, so the source sink and change hook are no-ops.
  installSettingsSection(ctx, NS, Config, config, {
    setSource: () => {},
    onChange: () => {},
  })

  // Official extension point (dsh-host-webserver): exact route serving the
  // AI-generated-phrases endpoint; missing webServer only warns (usage-stats
  // precedent) — the card's generate button will surface a transport error.
  const webServer = ctx.get('webServer') as
    | { register(route: { kind: 'exact'; path: string; handler: (req: never, res: never) => void }): () => void }
    | undefined
  if (webServer !== undefined && typeof webServer.register === 'function') {
    webServer.register({
      kind: 'exact',
      path: '/turn-status/generate',
      handler: routeGenerate(createGenerateRoutes((name) => ctx.get(name))) as never,
    })
  } else {
    console.warn('[dsh-turn-status] webServer service missing — generate route not registered')
  }
}
