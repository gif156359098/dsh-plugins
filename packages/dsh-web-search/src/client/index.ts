import type { Context as ClientContext } from '@deepseek-ai/cordis'
import type { ConfigForm } from '@deepseek-ai/dsh-client-ui-settings/client'
// 类型级 import：拉入 ctx.locale 的 declare module 增强（dsh-client-locale）。
// eslint-disable-next-line @typescript-eslint/no-unused-vars -- 类型级 import：拉入 declare module 增强，构建时被 esbuild 擦除
import type { LocaleRuntime } from '@deepseek-ai/dsh-client-locale/client'
// 类型级 import：拉入 ctx.slots 的声明（dsh-client-ui-renderer）。
import type {} from '@deepseek-ai/dsh-client-ui-renderer/client'
// 类型级 import：声明 SlotMap['plugins.bundle.config']（dsh-client-ui-plugin-manager）。
import type {} from '@deepseek-ai/dsh-client-ui-plugin-manager/client'
import { SETTINGS_NAMESPACE } from '../shared.js'
import { WebSearchCard } from './WebSearchCard.js'
import { NS, en, zh } from './locales.js'

export const inject = ['slots', 'locale', 'configForms']

export function apply(ctx: ClientContext): void {
  ctx.effect(() => ctx.locale.register(NS, { zh, en }), 'dsh-web-search: dictionaries')
  const t = ctx.locale.bind(NS) as (key: string) => string
  const scope = ctx.configForms.get<Record<string, unknown>>(SETTINGS_NAMESPACE)

  ctx.slots.inject('plugins.bundle.config', () =>
    ctx.slots.register(
      {
        name: 'plugins.bundle.config',
        key: '@sb156359098/dsh-web-search',
        locale: NS,
        inject: (): {
          scope: ConfigForm<unknown>
          t: (key: string) => string
          locale: string
        } => ({
          scope,
          t,
          locale: ctx.locale.getSnapshot().active,
        }),
      },
      WebSearchCard,
    ),
  )
}
