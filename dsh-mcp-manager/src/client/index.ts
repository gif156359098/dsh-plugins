import type { ClientContext, SettingsScope } from '@deepseek-ai/dsh-client-runtime/client'
// 类型级 import：把各包对 cordis Context / SlotMap 的 declare module 合并拉进本包程序。
// ctx.settingsScope ← dsh-client-ui-settings；SlotMap['settings.plugin.item'] ←
// dsh-client-ui-settings-plugins；ctx.locale ← dsh-client-locale。
// 删除会使上述 ctx.* 属性/插槽键类型检查失败。
// eslint-disable-next-line @typescript-eslint/no-unused-vars -- 类型级 import：拉入 declare module 增强（见上），构建时被 esbuild 擦除
import type { LocaleRuntime } from '@deepseek-ai/dsh-client-locale/client'
// eslint-disable-next-line @typescript-eslint/no-unused-vars -- 同上：声明 Context.settingsScope
import type { SettingsScopeBinder } from '@deepseek-ai/dsh-client-ui-settings/client'
// eslint-disable-next-line @typescript-eslint/no-unused-vars -- 同上：声明 SlotMap['settings.plugin.item']
import type { SettingsPluginItemOwnerProps } from '@deepseek-ai/dsh-client-ui-settings-plugins/client'
import { McpCard } from './McpCard.js'
import { createMcpApi } from './api.js'
import { NS, en, zh } from './locales.js'

export const inject = ['slots', 'locale', 'settingsScope']

export function apply(ctx: ClientContext): void {
  ctx.effect(() => ctx.locale.register(NS, { zh, en }), 'dsh-mcp-manager: dictionaries')
  const t = ctx.locale.bind(NS) as (key: string) => string
  const scope = ctx.settingsScope.bind({ namespace: 'mcp-manager' })
  const api = createMcpApi()

  ctx.slots.inject('settings.plugin.item', () =>
    ctx.slots.register(
      {
        name: 'settings.plugin.item',
        // rc.7 契约：keyed slot 以 settings namespace 为 key（owner 按 entryKey 派发）；
        // keyed 无 order/label（list 专属），t 由 locale seat 提供
        key: 'mcp-manager',
        locale: NS,
        // 显式返回注解：无上下文字面量类型时三元会拓宽成 string，导致注册表把
        // 组件 props 推断为 locale: string，与 McpCardProps 的 'zh' | 'en' 冲突。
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
      McpCard,
    ),
  )
}
