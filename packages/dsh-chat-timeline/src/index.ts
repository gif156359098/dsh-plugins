import { Context } from '@deepseek-ai/cordis'
import z from '@deepseek-ai/schemastery'
import type {} from '@deepseek-ai/dsh-settings'
import { timelineProjection } from './projection.js'

export const name = 'dsh-chat-timeline'

/** Settings namespace for the chat timeline rail. */
export const NS = 'chat-timeline'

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
  // ctx.inject: settings 是异步可用的 service，直接 ctx.settings 访问会因
  // 未声明 inject 报错；回调在 settings 可用后执行，加载时序无关。
  ctx.inject(['settings'], (settingsCtx) => {
    settingsCtx.settings.installSection(ctx, NS, Config, config, {
      setSource: () => {},
      onChange: () => {},
    })
  })
  // 会话投影单元：增量统计整个会话的用户消息（全会话覆盖，含未加载的
  // 更早历史）——client 时间线数据源，持久化缓存保证刷新秒出。投影系统
  // 缺席的组装（headless 等）自动跳过，不影响其余功能。
  ctx.inject(['sessionProjections'], (projectionCtx) => {
    projectionCtx.sessionProjections.register(timelineProjection)
  })
}
