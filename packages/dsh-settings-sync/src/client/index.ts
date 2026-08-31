import type { Context as ClientContext } from '@deepseek-ai/cordis'
// 类型级 import：拉入 settings.section 的 SlotMap 声明（dsh-client-ui-settings）与 ctx.settingsScope
// eslint-disable-next-line @typescript-eslint/no-unused-vars
import type { SettingsScopeBinder } from '@deepseek-ai/dsh-client-ui-settings/client'
// eslint-disable-next-line @typescript-eslint/no-unused-vars
import type { LocaleRuntime } from '@deepseek-ai/dsh-client-locale/client'
// 类型级 import：0.1.2-alpha.2 起 ctx.slots 声明由 dsh-client-ui-renderer/client 提供（替代原 dsh-client-runtime）
import type {} from '@deepseek-ai/dsh-client-ui-renderer/client'
import { SyncSection } from './SyncSection.js'
import { createSyncApi } from './api.js'
import { NS, en, zh } from './locales.js'

export const inject = ['slots', 'locale', 'settingsScope']

export function apply(ctx: ClientContext): void {
  ctx.effect(() => ctx.locale.register(NS, { zh, en }), 'dsh-settings-sync: dictionaries')
  const t = ctx.locale.bind(NS) as (key: string, params?: Record<string, string>) => string
  const api = createSyncApi()

  // settings.section（官方设置弹窗侧边栏页面，order 22 紧跟 MCP 服务 21，
  // 保证第三方插件排在全部官方 section 之后）：
  // 每页一个侧边栏条目，id 驱动导航、label 本地化。
  ctx.slots.inject('settings.section', () =>
    ctx.slots.register(
      {
        name: 'settings.section',
        id: 'settings-sync',
        order: 22,
        label: () => t('nav'),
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
      SyncSection,
    ),
  )
}
