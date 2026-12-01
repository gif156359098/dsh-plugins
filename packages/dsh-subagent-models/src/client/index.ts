/**
 * dsh-subagent-models 浏览器半：
 * 1. 输入框底部（`conversation.input.left`）的条件 Icon —— 只在存在差异时出现；
 * 2. 斜杠命令 `/subagent-models` 的**客户端贡献**（带官方图标与中文标题）。
 *
 * 主页面的「子代理」Tab 已移除：同步入口收敛为「条件 Icon + 命令」两个轻入口。
 */
import type { Context as ClientContext } from '@deepseek-ai/cordis'
// 类型级 import：拉入 SlotMap['conversation.input.left'] 与 InputActions/InputState 声明
import type {} from '@deepseek-ai/dsh-client-ui-conversation/client'
import type {} from '@deepseek-ai/dsh-client-locale/client'
import type {} from '@deepseek-ai/dsh-client-ui-renderer/client'
import type {} from '@deepseek-ai/dsh-client-ui-settings/client'
// 类型级 import：声明 SlotMap['plugins.bundle.config']（侧栏「插件」页的插件配置落点）
import type {} from '@deepseek-ai/dsh-client-ui-plugin-manager/client'
import { installSubagentModelsCommand, type CommandUiLike } from './commands.js'
import { NS, en, zh } from './locales.js'
import { SettingsCard } from './settings-card.jsx'
import { SyncIcon } from './SyncIcon.jsx'

/** slots/locale/configForms 是 Icon 的基础面；commandUi 走独立注入，缺了只少命令。 */
export const inject = ['slots', 'locale', 'configForms']

/** 官方「子代理模型选择」配置条目 id，与 host 的 SETTINGS_NS 保持一致。 */
export const SUBAGENT_SETTINGS_NS = 'subagent-model-selection-settings'

/** 官方斜杠面板控制器的最小结构面（避免依赖官方包类型）。 */
export interface InputTriggerControllerLike {
  toggleSource(
    source: string,
    hit: {
      trigger: '/' | '@'
      query: string
      quoted: boolean
      position: 'leading' | 'inline'
      span: { start: number; end: number; draftRev: number }
    },
  ): void
}

/**
 * 取官方 input-trigger 控制器：用它程序化打开 `/` 命令面板。
 * 拿不到时返回 undefined，图标退化为「插入命令文本」的旧行为。
 */
function readTriggers(ctx: ClientContext): InputTriggerControllerLike | undefined {
  try {
    const getter = (ctx as unknown as { get(name: string): unknown }).get
    const service = getter.call(ctx, 'inputTriggers')
    return service !== null && typeof service === 'object'
      ? (service as unknown as InputTriggerControllerLike)
      : undefined
  } catch {
    return undefined
  }
}

export function apply(ctx: ClientContext): void {
  ctx.effect(() => ctx.locale.register(NS, { zh, en }), 'dsh-subagent-models: dictionaries')
  const t = ctx.locale.bind(NS) as (key: string) => string

  ctx.slots.inject('conversation.input.left', () =>
    ctx.slots.register(
      {
        name: 'conversation.input.left',
        id: 'dsh-subagent-models',
        // order 6：排在 dsh-quick-phrases 星芒（5）之后、dsh-input-history（10）之前，
        // 紧邻「访问模式 / 星芒」右侧；排到 input-history 之后会被它预留的徽标占位挤开。
        order: 6,
        locale: NS,
        inject: (sessionId: string) => ({
          sessionId: String(sessionId),
          t,
          settings: ctx.configForms.get(SUBAGENT_SETTINGS_NS),
          triggers: readTriggers(ctx),
        }),
      },
      SyncIcon,
    ),
  )

  // 插件设置表单：注册在侧栏「插件」页的 keyed slot（键是组合包名），
  // 渲染在该组合包页面的描述与行之间。数据面是插件自身的 config 命名空间。
  ctx.slots.inject('plugins.bundle.config', () =>
    ctx.slots.register(
      {
        name: 'plugins.bundle.config',
        key: '@gif156359098/dsh-subagent-models',
        locale: NS,
        inject: () => ({
          scope: ctx.configForms.get('dsh-subagent-models'),
          t,
        }),
      },
      SettingsCard,
    ),
  )

  // 命令贡献单独一层注入：commandUi 缺失时图标照常工作，只是菜单里没有这条命令。
  const scoped = ctx as unknown as {
    inject(deps: string[], callback: (scope: unknown) => unknown): unknown
  }
  if (typeof scoped.inject !== 'function') return
  scoped.inject(['commandUi'], (scope) => {
    const commandUi = (scope as { get(name: string): unknown }).get('commandUi') as
      CommandUiLike | undefined
    if (commandUi === undefined) return
    const dispose = installSubagentModelsCommand({ commandUi, t })
    if (dispose !== undefined) ctx.effect(() => dispose, 'dsh-subagent-models: command')
  })
}
