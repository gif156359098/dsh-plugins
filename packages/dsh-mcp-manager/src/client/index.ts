import type { Context as ClientContext } from '@deepseek-ai/cordis'
import type { SettingsScope } from '@deepseek-ai/dsh-client-ui-settings/client'
// 类型级 import：把各包对 cordis Context / SlotMap 的 declare module 合并拉进本包程序。
// ctx.settingsScope ← dsh-client-ui-settings；ctx.locale ← dsh-client-locale。
// 删除会使上述 ctx.* 属性类型检查失败。
// eslint-disable-next-line @typescript-eslint/no-unused-vars -- 类型级 import：拉入 declare module 增强（见上），构建时被 esbuild 擦除
import type { LocaleRuntime } from '@deepseek-ai/dsh-client-locale/client'
// 类型级 import：0.1.2-alpha.2 起 ctx.slots 声明由 dsh-client-ui-renderer/client 提供（替代原 dsh-client-runtime）
import type {} from '@deepseek-ai/dsh-client-ui-renderer/client'
// eslint-disable-next-line @typescript-eslint/no-unused-vars -- 同上：声明 Context.settingsScope
import type { SettingsScopeBinder } from '@deepseek-ai/dsh-client-ui-settings/client'
// 类型级 import：声明 SlotMap['plugins.bundle.config']（0.1.6-alpha.2 起插件自带配置的落点，
// 由侧栏「插件」页 ui-plugin-manager 声明）。不加则下面 slots.register 的 slot 名编译失败。
import type {} from '@deepseek-ai/dsh-client-ui-plugin-manager/client'
import { McpPanel } from './McpPanel.js'
import { createMcpApi } from './api.js'
import { NS, en, zh } from './locales.js'

/** 组合包名：profile 的 dsh.profile.bundles 里列的就是它，patch 行 id 亦为包名。 */
const PKG = '@gif156359098/dsh-mcp-manager'

export const inject = ['slots', 'locale', 'settingsScope']

export function apply(ctx: ClientContext): void {
  ctx.effect(() => ctx.locale.register(NS, { zh, en }), 'dsh-mcp-manager: dictionaries')
  const t = ctx.locale.bind(NS) as (key: string) => string
  const scope = ctx.settingsScope.bind({ namespace: 'mcp-manager' })
  const api = createMcpApi()

  // 0.1.6-alpha.2 契约：插件自带的配置/管理界面注册在侧栏「插件」页声明的 keyed slot，
  // 键为组合包名，渲染在该组合包详情页的「描述」与「包含的组件」之间（官方
  // PluginManagerPage 的 renderSlot('plugins.bundle.config', { view: 'page' }, { entryKey: pkg.name })）。
  // 旧版用的 settings.section（设置弹窗左侧导航一页）已不再承载本插件的管理台；
  // settings.plugin.item 与该卡片 UI 更是在 alpha.2 被官方整体删除。
  ctx.slots.inject('plugins.bundle.config', () =>
    ctx.slots.register(
      {
        name: 'plugins.bundle.config',
        key: PKG,
        locale: NS,
        // 显式返回注解：无上下文字面量类型时三元会拓宽成 string，导致注册表把
        // 组件 props 推断为 locale: string，与 McpPanelProps 的 'zh' | 'en' 冲突。
        inject: (): {
          scope: SettingsScope<unknown>
          t: (key: string) => string
          api: ReturnType<typeof createMcpApi>
          locale: 'zh' | 'en'
        } => ({
          scope,
          t,
          api,
          locale: ctx.locale.getSnapshot().active.toLowerCase().startsWith('zh') ? 'zh' : 'en',
        }),
      },
      McpPanel,
    ),
  )
}
