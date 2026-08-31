import type { Context as ClientContext } from '@deepseek-ai/cordis'
import type { SettingsScope } from '@deepseek-ai/dsh-client-ui-settings/client'
// 类型级 import：把各包对 cordis Context / SlotMap 的 declare module 合并拉进本包程序。
// ctx.locale ← dsh-client-locale；ctx.settingsScope + SlotMap['settings.section'] ←
// dsh-client-ui-settings；SlotMap['conversation.view'] ← dsh-client-ui-conversation。
// 删除会使上述 ctx.* 属性/插槽键类型检查失败（dsh-mcp-manager 同款模式）。
// eslint-disable-next-line @typescript-eslint/no-unused-vars -- 类型级 import：拉入 declare module 增强（见上），构建时被 esbuild 擦除
import type { LocaleRuntime } from '@deepseek-ai/dsh-client-locale/client'
// 类型级 import：0.1.2-alpha.2 起 ctx.slots 声明由 dsh-client-ui-renderer/client 提供（替代原 dsh-client-runtime）
import type {} from '@deepseek-ai/dsh-client-ui-renderer/client'
// eslint-disable-next-line @typescript-eslint/no-unused-vars -- 同上：Context.settingsScope + SlotMap['settings.section']
import type { SettingsScopeBinder } from '@deepseek-ai/dsh-client-ui-settings/client'
// eslint-disable-next-line @typescript-eslint/no-unused-vars -- 同上：SlotMap['conversation.view']（dsh-client-ui-conversation 声明，官方 conversation 组合 props 类型）
import type { ConversationSlotProps } from '@deepseek-ai/dsh-client-ui-conversation/client'
// eslint-disable-next-line @typescript-eslint/no-unused-vars -- 同上：ui-slots 的 SlotMap / LocaleNamespaceMap 定义（合并的宿主模块）
import type { PropsRuntime } from '@deepseek-ai/dsh-client-ui-slots'
import { createMemsearchApi } from './api.js'
import { MemoryCenterPage, type Mode } from './MemoryCenterPage.js'
import { MemoryView } from './MemoryView.js'
import { NS, en, zh } from './locales.js'

// 'memsearch' 命名空间合并进 LocaleNamespaceMap（mcp-manager 同款声明，置于 locales.ts；
// 本包字典为 Record<string, string> 且本任务只允许提交 index.ts，故声明内联在此）。
// 缺失会让 ctx.locale.register / bind 与注册项 locale: NS 的类型检查失败。
declare module '@deepseek-ai/dsh-client-ui-slots' {
  interface LocaleNamespaceMap {
    /** dsh-memsearch 字典键（en/zh 双语平衡，键域同 string）。 */
    memsearch: string
  }
}

export const inject = ['slots', 'locale', 'settingsScope']

export function apply(ctx: ClientContext): void {
  ctx.effect(() => ctx.locale.register(NS, { zh, en }), 'dsh-memsearch: dictionaries')
  const t = ctx.locale.bind(NS) as (key: string, params?: Record<string, string>) => string
  const api = createMemsearchApi()

  // 设置中心一级侧边栏「记忆中心」（order 23，紧跟设置同步 22，排在全部官方 section 之后）
  ctx.slots.inject('settings.section', () =>
    ctx.slots.register(
      {
        name: 'settings.section',
        id: 'memsearch',
        order: 23,
        label: () => t('nav'),
        locale: NS,
        // 显式返回注解：无上下文字面量类型时三元会拓宽成 string，导致注册表把
        // 组件 props 推断为 locale: string，与 MemoryCenterPageProps 的 'zh' | 'en' 冲突。
        inject: (): {
          scope: SettingsScope<unknown>
          api: ReturnType<typeof createMemsearchApi>
          t: (key: string, params?: Record<string, string>) => string
          locale: 'zh' | 'en'
        } => ({
          scope: ctx.settingsScope.bind({ namespace: 'memsearch' }),
          api,
          t,
          locale: ctx.locale.getSnapshot().active.toLowerCase().startsWith('zh') ? 'zh' : 'en',
        }),
      },
      MemoryCenterPage,
    ),
  )

  // 会话页顶部 tab 环：「记忆」标签（order 20，紧跟官方 chat 0 / trajectory 之后）。
  // 会话 scope：sessionId 由框架注入，host 路由按会话 cwd 定位该项目 .memsearch；
  // MemoryView 铺满 viewArea 可用高度（与轨迹一致，对齐输入区）。
  ctx.slots.inject('conversation.view', () =>
    ctx.slots.register(
      {
        name: 'conversation.view',
        id: 'memsearch-memory',
        order: 20,
        label: () => t('view.memory'),
        locale: NS,
        inject: (): {
          api: ReturnType<typeof createMemsearchApi>
          t: (key: string, params?: Record<string, string>) => string
        } => ({ api, t }),
      },
      MemoryView,
    ),
  )
}

export type { Mode }
