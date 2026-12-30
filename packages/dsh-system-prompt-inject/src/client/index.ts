import type { Context as ClientContext } from '@deepseek-ai/cordis'
import type { ConfigForm } from '@deepseek-ai/dsh-client-ui-settings/client'
// 类型级 import：拉入 ctx.locale 的 declare module 增强。
// eslint-disable-next-line @typescript-eslint/no-unused-vars -- 类型级 import：拉入 declare module 增强，构建时被 esbuild 擦除
import type { LocaleRuntime } from '@deepseek-ai/dsh-client-locale/client'
// 类型级 import：拉入 ctx.slots 的声明。
import type {} from '@deepseek-ai/dsh-client-ui-renderer/client'
// 类型级 import：声明 SlotMap['plugins.bundle.config']（侧栏「插件」页的配置落点）。
import type {} from '@deepseek-ai/dsh-client-ui-plugin-manager/client'
import { SystemPromptCard } from './SystemPromptCard.js'
import { NS, en, zh } from './locales.js'
import { SETTINGS_NAMESPACE } from './settings.js'

/** Cordis 服务注入：槽位、本地化与官方设置表单。 */
export const inject = ['slots', 'locale', 'configForms']

/**
 * 客户端入口：注册本包字典，并把配置表单挂到侧栏「插件」页的组合包配置槽位。
 * @param ctx - 客户端 cordis 上下文
 */
export function apply(ctx: ClientContext): void {
  ctx.effect(() => ctx.locale.register(NS, { zh, en }), 'dsh-system-prompt-inject: dictionaries')
  const t = ctx.locale.bind(NS) as (key: string) => string
  const scope = ctx.configForms.get<Record<string, unknown>>(SETTINGS_NAMESPACE)

  // 官方内置预设的显示名在 settings.agentPreset 命名空间；未注册时降级到内置字典。
  let presetT: ((key: string) => string) | null = null
  try {
    presetT = ctx.locale.bind('settings.agentPreset') as (key: string) => string
  } catch {
    presetT = null // 官方字典不可用：组件内部回退内置名称
  }

  ctx.slots.inject('plugins.bundle.config', () =>
    ctx.slots.register(
      {
        name: 'plugins.bundle.config',
        key: '@sb156359098/dsh-system-prompt-inject',
        locale: NS,
        inject: (): {
          scope: ConfigForm<unknown>
          t: (key: string) => string
          locale: 'zh' | 'en'
          presetT: ((key: string) => string) | null
        } => ({
          scope,
          t,
          locale: ctx.locale.getSnapshot().active.toLowerCase().startsWith('zh') ? 'zh' : 'en',
          presetT,
        }),
      },
      SystemPromptCard,
    ),
  )
}
