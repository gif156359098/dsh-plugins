import type { Context as ClientContext } from '@deepseek-ai/cordis'
import type { ConfigForm } from '@deepseek-ai/dsh-client-ui-settings/client'
// 类型级 import：把各包对 cordis Context / SlotMap 的 declare module 合并拉进本包程序。
// eslint-disable-next-line @typescript-eslint/no-unused-vars -- 类型级 import：拉入 declare module 增强，构建时被 esbuild 擦除
import type { LocaleRuntime } from '@deepseek-ai/dsh-client-locale/client'
// 类型级 import：ctx.slots 声明由 dsh-client-ui-renderer/client 提供
import type {} from '@deepseek-ai/dsh-client-ui-renderer/client'
// 类型级 import：声明 SlotMap['plugins.bundle.config']
import type {} from '@deepseek-ai/dsh-client-ui-plugin-manager/client'
import { ConfigCard } from './ConfigCard.js'
import { NS, en, zh } from './locales.js'
import { SETTINGS_NAMESPACE, SLOT_KEY } from './settings.js'

export const inject = ['slots', 'locale', 'configForms']

export function apply(ctx: ClientContext): void {
  ctx.effect(() => ctx.locale.register(NS, { zh, en }), 'dsh-fastsh: dictionaries')
  const t = ctx.locale.bind(NS) as (key: string) => string
  const scope = ctx.configForms.get<{
    persistent?: boolean
    fastshPath?: string
    discoveryMode?: string
    replaceOfficialTools?: boolean
    preserveOfficialBash?: boolean
    timeoutMs?: number
  }>(SETTINGS_NAMESPACE)

  ctx.slots.inject('plugins.bundle.config', () =>
    ctx.slots.register(
      {
        name: 'plugins.bundle.config',
        // 0.1.6-alpha.2 契约：插件自带的配置注册在侧栏「插件」页的 keyed slot，键为组合包名。
        key: SLOT_KEY,
        locale: NS,
        inject: (): { scope: ConfigForm<unknown>; t: (key: string) => string } => ({
          scope: scope as unknown as ConfigForm<unknown>,
          t,
        }),
      },
      ConfigCard,
    ),
  )
}
