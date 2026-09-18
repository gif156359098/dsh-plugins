import type { Context as ClientContext } from '@deepseek-ai/cordis'
// 类型级 import：拉入 ctx.settingsScope 的 declare module 增强（dsh-client-ui-settings）
// eslint-disable-next-line @typescript-eslint/no-unused-vars
import type { SettingsScopeBinder } from '@deepseek-ai/dsh-client-ui-settings/client'
// eslint-disable-next-line @typescript-eslint/no-unused-vars
import type { LocaleRuntime } from '@deepseek-ai/dsh-client-locale/client'
// 类型级 import：0.1.2-alpha.2 起 ctx.slots 声明由 dsh-client-ui-renderer/client 提供（替代原 dsh-client-runtime）
import type {} from '@deepseek-ai/dsh-client-ui-renderer/client'
// 类型级 import：声明 SlotMap['plugins.bundle.config']（0.1.6-alpha.2 起插件自带配置的落点，
// 由侧栏「插件」页 ui-plugin-manager 声明）。不加则下面 slots.register 的 slot 名编译失败。
import type {} from '@deepseek-ai/dsh-client-ui-plugin-manager/client'
import { SyncPanel } from './SyncPanel.js'
import { createSyncApi } from './api.js'
import { NS, en, zh } from './locales.js'

/** 组合包名：profile 的 dsh.profile.bundles 里列的就是它，patch 行 id 亦为包名。 */
const PKG = '@gif156359098/dsh-settings-sync'

export const inject = ['slots', 'locale', 'settingsScope']

export function apply(ctx: ClientContext): void {
  ctx.effect(() => ctx.locale.register(NS, { zh, en }), 'dsh-settings-sync: dictionaries')
  const t = ctx.locale.bind(NS) as (key: string, params?: Record<string, string>) => string
  const api = createSyncApi()

  // 0.1.6-alpha.2 契约：同步管理台注册在侧栏「插件」页声明的 keyed slot，键为组合包名，
  // 渲染在该组合包详情页的「描述」与「包含的组件」之间（官方 PluginManagerPage 的
  // renderSlot('plugins.bundle.config', { view: 'page' }, { entryKey: pkg.name })）。
  // 旧版用的 settings.section（设置弹窗左侧导航一页）不再承载本插件的管理台。
  ctx.slots.inject('plugins.bundle.config', () =>
    ctx.slots.register(
      {
        name: 'plugins.bundle.config',
        key: PKG,
        locale: NS,
        inject: (): {
          api: ReturnType<typeof createSyncApi>
          t: (key: string, params?: Record<string, string>) => string
          locale: 'zh' | 'en'
        } => ({
          api,
          t,
          locale: ctx.locale.getSnapshot().active.toLowerCase().startsWith('zh') ? 'zh' : 'en',
        }),
      },
      SyncPanel,
    ),
  )
}
