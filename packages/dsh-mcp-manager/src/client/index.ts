import type { Context as ClientContext } from '@deepseek-ai/cordis'
import type { SettingsScope } from '@deepseek-ai/dsh-client-ui-settings/client'
// 类型级 import：把各包对 cordis Context / SlotMap 的 declare module 合并拉进本包程序。
// ctx.settingsScope ← dsh-client-ui-settings；SlotMap['settings.section'] ←
// dsh-client-ui-settings；ctx.locale ← dsh-client-locale。
// 删除会使上述 ctx.* 属性/插槽键类型检查失败。
// eslint-disable-next-line @typescript-eslint/no-unused-vars -- 类型级 import：拉入 declare module 增强（见上），构建时被 esbuild 擦除
import type { LocaleRuntime } from '@deepseek-ai/dsh-client-locale/client'
// 类型级 import：0.1.2-alpha.2 起 ctx.slots 声明由 dsh-client-ui-renderer/client 提供（替代原 dsh-client-runtime）
import type {} from '@deepseek-ai/dsh-client-ui-renderer/client'
// eslint-disable-next-line @typescript-eslint/no-unused-vars -- 同上：声明 Context.settingsScope 与 SlotMap['settings.section']
import type { SettingsScopeBinder } from '@deepseek-ai/dsh-client-ui-settings/client'
import { McpSettingsSection } from './McpSettingsSection.js'
import { createMcpApi } from './api.js'
import { NS, en, zh } from './locales.js'

export const inject = ['slots', 'locale', 'settingsScope']

export function apply(ctx: ClientContext): void {
  ctx.effect(() => ctx.locale.register(NS, { zh, en }), 'dsh-mcp-manager: dictionaries')
  const t = ctx.locale.bind(NS) as (key: string) => string
  const scope = ctx.settingsScope.bind({ namespace: 'mcp-manager' })
  const api = createMcpApi()

  // settings.section（官方设置弹窗侧边栏页面，order 21 紧跟官方「Agent 预设」20，
  // 保证第三方插件排在全部官方 section 之后）：
  // 每页一个侧边栏条目，id 驱动导航、label 本地化。UI 从 settings.plugin.item
  // 配置卡片上提一级：列表 + 弹窗编辑，而非卡片内联表单。
  ctx.slots.inject('settings.section', () =>
    ctx.slots.register(
      {
        name: 'settings.section',
        id: 'mcp-manager',
        order: 21,
        label: () => t('nav'),
        locale: NS,
        // 显式返回注解：无上下文字面量类型时三元会拓宽成 string，导致注册表把
        // 组件 props 推断为 locale: string，与 McpSettingsSectionProps 的 'zh' | 'en' 冲突。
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
      McpSettingsSection,
    ),
  )
}
