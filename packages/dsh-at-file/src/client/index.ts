import type { Context as ClientContext } from '@deepseek-ai/cordis'
// 类型级 import：把各包对 cordis Context / SlotMap 的 declare module 合并拉进本包程序。
// ctx.locale ← dsh-client-locale；ctx.settingsScope ← dsh-client-ui-settings；
// SlotMap['settings.plugin.item'] ← dsh-client-ui-settings-plugins（slot 契约由声明方包提供）。
// 删除会使 ctx.locale/ctx.settingsScope/插槽键类型检查失败（实测 TS2339/TS2345）。
// eslint-disable-next-line @typescript-eslint/no-unused-vars -- 类型级 import：拉入 declare module 增强（见上），构建时被 esbuild 擦除
import type { LocaleRuntime } from '@deepseek-ai/dsh-client-locale/client'
// 类型级 import：0.1.2-alpha.2 起 ctx.slots 声明由 dsh-client-ui-renderer/client 提供（替代原 dsh-client-runtime）
import type {} from '@deepseek-ai/dsh-client-ui-renderer/client'
// 同上：ctx.sessions 声明由 dsh-api-session-controller/client 提供
import type {} from '@deepseek-ai/dsh-api-session-controller/client'
// eslint-disable-next-line @typescript-eslint/no-unused-vars -- 同上：声明 Context.settingsScope
import type { SettingsScopeBinder } from '@deepseek-ai/dsh-client-ui-settings/client'
// eslint-disable-next-line @typescript-eslint/no-unused-vars -- 同上：声明 SlotMap['settings.plugin.item']
import type { SettingsPluginItemOwnerProps } from '@deepseek-ai/dsh-client-ui-settings-plugins/client'
import { configFromScope, createFileSource } from './source.js'
import { injectMenuStyle } from './menu-override.js'
import { AtFileSettingsCard } from './AtFileSettingsCard.js'
import { NS, en, zh } from './locales.js'

export const inject = ['inputTriggers', 'sessions', 'slots', 'locale', 'settingsScope']

export function apply(ctx: ClientContext): void {
  injectMenuStyle()
  ctx.effect(() => ctx.locale.register(NS, { zh, en }), 'dsh-at-file: dictionaries')
  const t = ctx.locale.bind(NS) as (key: string) => string
  const scope = ctx.settingsScope.bind({ namespace: 'at-file' })
  const inputTriggers = ctx.inputTriggers
  const source = createFileSource({
    sessions: ctx.sessions,
    getConfig: () => configFromScope(scope),
  })
  ctx.effect(() => inputTriggers.registerSource(source), 'dsh-at-file: @ source')
  ctx.slots.inject('settings.plugin.item', () =>
    ctx.slots.register(
      {
        name: 'settings.plugin.item',
        // rc.7 契约：keyed slot 以 settings namespace 为 key（owner 按 entryKey 派发）；
        // keyed 无 order/label（list 专属），t 由 locale seat 提供
        key: 'at-file',
        locale: NS,
        inject: () => ({ scope, t }),
      },
      AtFileSettingsCard,
    ),
  )
}
