import { Context } from '@deepseek-ai/cordis'
import z from '@deepseek-ai/schemastery'
import { installSettingsSection, settingsNamespace } from '@deepseek-ai/dsh-settings'

export const name = 'dsh-chat-timeline'

/** Settings namespace for the chat timeline rail. */
export const NS = settingsNamespace('chat-timeline')

/** Composition schema: `enabled` master switch, `side` rail placement. */
export const Config = z.object({
  enabled: z.boolean().default(true),
  side: z.union([z.const('left'), z.const('right')]).default('right'),
})

/**
 * Resolved config shape (schema output type).
 * NOTE: schemastery 3.18.1 exposes no `z.infer` (TS2702), so this mirrors
 * dsh-turn-fold's TurnFoldConfig: a structural interface kept in sync with
 * `Config`.
 */
export interface TimelineConfig {
  enabled: boolean
  side: 'left' | 'right'
}

export function apply(ctx: Context, config: TimelineConfig): void {
  // Canonical optional-settings wiring (same as dsh-turn-fold): register the
  // namespace with the composition entry as base; the client reads the
  // resolved section through its own settingsScope bind. The host has no
  // server-side behavior, so the source sink and change hook are no-ops.
  installSettingsSection(ctx, NS, Config, config, {
    setSource: () => {},
    onChange: () => {},
  })
}
