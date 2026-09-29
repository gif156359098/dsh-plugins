import type { Context as ClientContext } from '@deepseek-ai/cordis'
import type { ConfigForm } from '@deepseek-ai/dsh-client-ui-settings/client'
// 类型级 import：把各包对 cordis Context / SlotMap 的 declare module 合并拉进本包程序。
// ctx.configForms ← dsh-client-ui-settings（0.1.7-alpha.1 起取代 ctx.settingsScope）；
// ctx.locale ← dsh-client-locale。删除会使上述 ctx.* 属性类型检查失败。
// eslint-disable-next-line @typescript-eslint/no-unused-vars -- 类型级 import：拉入 declare module 增强（见上），构建时被 esbuild 擦除
import type { LocaleRuntime } from '@deepseek-ai/dsh-client-locale/client'
// 类型级 import：0.1.2-alpha.2 起 ctx.slots 声明由 dsh-client-ui-renderer/client 提供（替代原 dsh-client-runtime）
import type {} from '@deepseek-ai/dsh-client-ui-renderer/client'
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
import { SETTINGS_NAMESPACE } from './settings.js'

export const inject = ['slots', 'locale', 'configForms']

export function apply(ctx: ClientContext): void {
  ctx.effect(() => ctx.locale.register(NS, { zh, en }), 'dsh-turn-status: dictionaries')
  const t = ctx.locale.bind(NS) as (key: string) => string
  const scope = ctx.configForms.get<{
    enabled?: boolean
    phrases?: string[]
    refreshInterval?: number
  }>(SETTINGS_NAMESPACE)

  // Resolved config for the patcher: settings ready → resolved section;
  // not ready (loading/unavailable) → schema defaults (spec §4.3).
  let config: StatusConfig = {
    enabled: true,
    phrases: resolvePhrases([], ctx.locale.getSnapshot().active),
    refreshInterval: 30,
  }
  const refresh = (): void => {
    const snap = scope.getSnapshot()
    const value = snap.value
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
   * 官方状态原文候选（0.2.0-rc.1 起仍是两条，但模板键换了命名空间）：
   * - `chat.deepDiving`：**无时长**形态（回合刚开始、时长未知），
   *   zh 「深度求索中」/ en "Deep diving..."；
   * - `chat.deepDivingFor`（0.1.7 是 `message.turnProcess.deepDivingFor`）：
   *   **运行中 + 已有时长**形态，zh 「深度求索中，用时{duration}」/ en "Deep diving for {duration}"。
   *   这里只取 `{duration}` **之前的前缀** —— patcher 按前缀匹配并原样保留其后内容
   *   （也就是真实时长），所以给整条模板反而匹配不上。**英文这条必须给**：它不以
   *   带省略号的 "Deep diving..." 开头，缺了就英文环境永不命中。
   *
   * 动态绑定官方 chat 命名空间读当前 locale；字典未注册（返回 key 本身）时回退静态表。
   */
  const officialStatusTexts: OfficialTextProvider = (): readonly string[] => {
    let translate: ((key: string) => string) | null = null
    try {
      translate = ctx.locale.bind('chat')
    } catch {
      translate = null // bind 不可得：走静态兜底
    }
    if (translate === null) return DEFAULT_OFFICIAL_STATUS_TEXTS
    const read = translate
    const candidates: string[] = []
    const pushIfTranslated = (key: string): void => {
      const value = read(key)
      if (typeof value === 'string' && value !== '' && value !== key) candidates.push(value)
    }
    try {
      pushIfTranslated('chat.deepDiving')
    } catch {
      // 该键不可得：下面还有模板键，最后统一兜底
    }
    // 0.2.0-rc.1 的键是 chat.deepDivingFor；旧的 message.turnProcess.deepDivingFor 在
    // 0.1.7 上仍有效（跨版本同一份代码）。先新后旧，取到即停 —— 两者的 {duration}
    // 之前的前缀一致（zh「深度求索中，用时 」/ en "Deep diving for "）。
    for (const templateKey of ['chat.deepDivingFor', 'message.turnProcess.deepDivingFor']) {
      try {
        const template = read(templateKey)
        if (typeof template === 'string' && template !== '' && template !== templateKey) {
          const cut = template.indexOf('{duration}')
          const prefix = cut > 0 ? template.slice(0, cut) : ''
          if (prefix.trim() !== '') {
            candidates.push(prefix)
            break
          }
        }
      } catch {
        // 该键不可得：继续试下一个
      }
    }
    return candidates.length > 0 ? candidates : DEFAULT_OFFICIAL_STATUS_TEXTS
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
          scope: ConfigForm<unknown>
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
