import { Context } from '@deepseek-ai/cordis'
import z from '@deepseek-ai/schemastery'
import type {} from '@deepseek-ai/dsh-host-webserver'
import type {} from '@deepseek-ai/dsh-settings'
import { DEFAULT_EXCLUDE, searchFiles } from './search.js'
import { createSearchHandler, type AtFileConfig } from './handler.js'

export const name = 'dsh-at-file'
export const inject = ['webServer']
export const NS = 'at-file'

export const Config = z.object({
  enabled: z.boolean().default(true),
  includeDirs: z.boolean().default(true),
  exclude: z.array(z.string()).default([...DEFAULT_EXCLUDE]),
  // 快速过滤（v1.2）：字段名与 client FastRejectConfig / normalizeFastReject 严格一致，
  // 改动需同步 src/client/fast-reject.ts（沿用 DEFAULT_EXCLUDE 两处副本模式）。
  fastReject: z
    .object({
      cjkProse: z.object({
        enabled: z.boolean().default(true),
        minLength: z.number().default(12),
        dotExempt: z.boolean().default(true),
        slashExempt: z.boolean().default(true),
      }),
      invalidChar: z.object({
        enabled: z.boolean().default(true),
      }),
      indexFastMiss: z.object({
        enabled: z.boolean().default(true),
      }),
      segmentFastMiss: z.object({
        enabled: z.boolean().default(true),
      }),
      emptyQuery: z.union([z.const('require-input'), z.const('show-all')]).default('require-input'),
    })
    .default({
      cjkProse: { enabled: true, minLength: 12, dotExempt: true, slashExempt: true },
      invalidChar: { enabled: true },
      indexFastMiss: { enabled: true },
      segmentFastMiss: { enabled: true },
      emptyQuery: 'require-input',
    }),
})

export function apply(ctx: Context, config: AtFileConfig): void {
  let configSource: () => AtFileConfig = () => config
  // ctx.inject: settings 是异步可用的 service，直接 ctx.settings 访问会因
  // 未声明 inject 报错；回调在 settings 可用后执行，加载时序无关。
  ctx.inject(['settings'], (settingsCtx) => {
    settingsCtx.settings.installSection(ctx, NS, Config, config, {
      setSource: (current) => {
        configSource = current
      },
      onChange: () => {},
    })
  })
  ctx.effect(
    () =>
      ctx.webServer.register({
        kind: 'prefix',
        path: '/dsh-at-file',
        handler: createSearchHandler({
          getConfig: () => configSource(),
          search: (root, query, options) => searchFiles(root, query, options),
        }),
      }),
    'dsh-at-file: search route',
  )
}
