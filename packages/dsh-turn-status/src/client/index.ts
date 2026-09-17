import type { Context as ClientContext } from '@deepseek-ai/cordis'
import type { SettingsScope } from '@deepseek-ai/dsh-client-ui-settings/client'
// 类型级 import：把各包对 cordis Context / SlotMap 的 declare module 合并拉进本包程序。
// ctx.settingsScope ← dsh-client-ui-settings；SlotMap['settings.plugin.item'] ←
// dsh-client-ui-settings-plugins；ctx.locale ← dsh-client-locale。
// 删除会使上述 ctx.* 属性/插槽键类型检查失败。
// eslint-disable-next-line @typescript-eslint/no-unused-vars -- 类型级 import：拉入 declare module 增强（见上），构建时被 esbuild 擦除
import type { LocaleRuntime } from '@deepseek-ai/dsh-client-locale/client'
// 类型级 import：0.1.2-alpha.2 起 ctx.slots 声明由 dsh-client-ui-renderer/client 提供（替代原 dsh-client-runtime）
import type {} from '@deepseek-ai/dsh-client-ui-renderer/client'
// 类型级 import：声明 Context.settingsScope 与 SlotMap['settings.plugins.tab']
// （0.1.6-alpha.2 起设置分区的插件页槽位由本包声明；旧的 keyed settings.plugin.item 与
// SettingsPluginItemOwnerProps 已随该版移除）
// eslint-disable-next-line @typescript-eslint/no-unused-vars -- 类型级 import：拉入 declare module 增强（见上），构建时被 esbuild 擦除
import type { SettingsScopeBinder } from '@deepseek-ai/dsh-client-ui-settings/client'
// 类型级 import：声明 SlotMap['plugins.bundle.config']（0.1.6-alpha.2 起插件自带配置的落点，
// 由侧栏「插件」页声明；不 import 则 slot 名不在 SlotMap 里，注册处直接编译失败）
import type {} from '@deepseek-ai/dsh-client-ui-plugin-manager/client'
import {
  StatusPatcher,
  DEFAULT_OFFICIAL_STATUS_TEXTS,
  type OfficialTextProvider,
  type StatusConfig,
} from './patcher.js'
import { resolvePhrases } from './phrases.js'
import { StatusCard } from './StatusCard.js'
import { NS, en, zh } from './locales.js'

export const inject = ['slots', 'locale', 'settingsScope']

export function apply(ctx: ClientContext): void {
  ctx.effect(() => ctx.locale.register(NS, { zh, en }), 'dsh-turn-status: dictionaries')
  const t = ctx.locale.bind(NS) as (key: string) => string
  const scope = ctx.settingsScope.bind({ namespace: 'turn-status' })

  // Resolved config for the patcher: settings ready → resolved section;
  // not ready (loading/unavailable) → schema defaults (spec §4.3).
  let config: StatusConfig = {
    enabled: true,
    phrases: resolvePhrases([], ctx.locale.getSnapshot().active),
    refreshInterval: 30,
  }
  const refresh = (): void => {
    const snap = scope.getSnapshot()
    const value = snap.value as
      { enabled?: boolean; phrases?: string[]; refreshInterval?: number } | undefined
    if (snap.status !== 'ready' || value === undefined) return // keep defaults (spec §4.3)
    config = {
      enabled: value.enabled !== false,
      phrases: resolvePhrases(value.phrases ?? [], ctx.locale.getSnapshot().active),
      refreshInterval:
        typeof value.refreshInterval === 'number' && value.refreshInterval >= 0
          ? Math.min(3600, Math.floor(value.refreshInterval))
          : 30,
    }
  }
  refresh()
  ctx.effect(() => scope.subscribe(refresh), 'dsh-turn-status: settings sync')
  ctx.effect(() => ctx.locale.subscribe(refresh), 'dsh-turn-status: locale sync')

  /**
   * 官方状态原文候选：0.1.2-alpha.3 起官方 `chat.deepDiving` 随 locale 翻译
   * （zh: 「深度求索中...」/ en: "Deep diving..."），仅匹配英文原文会让中文
   * 环境永远判定失败。此处动态绑定官方 chat 命名空间读取当前 locale 的官方
   * 文本；字典未注册（返回 key 本身）时回退静态双语表。
   */
  const officialStatusTexts: OfficialTextProvider = (): readonly string[] => {
    const KEY = 'chat.deepDiving'
    try {
      const translated = ctx.locale.bind('chat')(KEY)
      if (typeof translated === 'string' && translated !== '' && translated !== KEY) {
        return [translated]
      }
    } catch {
      // bind 或字典不可得：走静态兜底
    }
    return DEFAULT_OFFICIAL_STATUS_TEXTS
  }

  ctx.effect(() => {
    if (typeof document === 'undefined') return () => {}
    const patcher = new StatusPatcher(document, () => config, officialStatusTexts)
    patcher.start()
    return () => patcher.dispose()
  }, 'dsh-turn-status: status patcher')

  ctx.slots.inject('plugins.bundle.config', () =>
    ctx.slots.register(
      {
        name: 'plugins.bundle.config',
        // 0.1.6-alpha.2 契约：插件自带的配置注册在侧栏「插件」页声明的 keyed slot，
        // 键为组合包名（本包在 profile 的 dsh.profile.bundles 里，patch 行 id 即包名），
        // 渲染在该组合包页面的描述与行之间；设置里的「插件」分区只保留只读清单
        // （官方 ui-settings-plugin-inventory）。旧的 keyed settings.plugin.item 与
        // 上一版误用的 settings.plugins.tab 都不再承载插件配置。
        key: '@gif156359098/dsh-turn-status',
        locale: NS,
        // 显式返回注解：无上下文字面量类型时三元会拓宽成 string，导致注册表把
        // 组件 props 推断为 locale: string，与 StatusCardProps 的 'zh' | 'en' 冲突。
        inject: (): {
          scope: SettingsScope<unknown>
          t: (key: string) => string
          locale: 'zh' | 'en'
        } => ({
          scope,
          t,
          locale: ctx.locale.getSnapshot().active.toLowerCase().startsWith('zh') ? 'zh' : 'en',
        }),
      },
      StatusCard,
    ),
  )
}
