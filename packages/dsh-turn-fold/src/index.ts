import { Context } from '@deepseek-ai/cordis'
import z from '@deepseek-ai/schemastery'
import type {} from '@deepseek-ai/dsh-settings'

export const name = 'dsh-turn-fold'

/** Settings namespace for the per-turn work folding. */
export const NS = 'turn-fold'

/** Composition schema: `enabled` master switch, `autoFold` auto-fold on turn completion. */
export const Config = z.object({
  enabled: z.boolean().default(true),
  autoFold: z.boolean().default(true),
})

/**
 * Resolved config shape (schema output type).
 * NOTE: schemastery 3.18.1 exposes no `z.infer` (TS2702), so this mirrors
 * dsh-at-file's AtFileConfig: a structural interface kept in sync with
 * `Config`.
 */
export interface TurnFoldConfig {
  enabled: boolean
  autoFold: boolean
}

export function apply(ctx: Context, config: TurnFoldConfig): void {
  // Canonical optional-settings wiring (same as dsh-at-file / dsh-turn-status):
  // register the namespace with the composition entry as base; the client reads
  // the resolved section through its own settingsScope bind. The host has no
  // server-side behavior, so the source sink and change hook are no-ops.
  // ctx.inject: settings 是异步可用的 service，直接 ctx.settings 访问会因
  // 未声明 inject 报错；回调在 settings 可用后执行，加载时序无关。
  ctx.inject(['settings'], (settingsCtx) => {
    settingsCtx.settings.installSection(ctx, NS, Config, config, {
      setSource: () => {},
      onChange: () => {},
    })
  })
}
