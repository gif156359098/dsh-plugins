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

/** 一个插入点（与 inputActions.captureInsertion() 的返回一致）。 */
export interface TokenSpanLike {
  start: number
  end: number
  draftRev: number
}

/**
 * 程序化打开官方 `/` 命令面板 —— 与用户手敲 `/` 完全等价，不往草稿写任何字符。
 *
 * 官方把能力分成两层：`ctx.inputTriggers` 是 Service（只有 registerSource / sessionOf），
 * `toggleSource` 挂在 per-session 的 controller 上。因此必须先用 `sessions.scope(id)`
 * 解析出 session scoped ctx，再交给 `sessionOf()` 换 controller。
 * 服务或会话未就绪时返回 false，由调用方降级。
 */
function createCommandPanelOpener(ctx: ClientContext) {
  const get = (name: string): unknown => {
    try {
      const getter = (ctx as unknown as { get(name: string): unknown }).get
      return getter.call(ctx, name)
    } catch {
      return undefined
    }
  }

  return (sessionId: string, span: TokenSpanLike): boolean => {
    try {
      const sessions = get('sessions') as
        | { scope?(id: string): unknown; binding?(id: string): { ctx?: unknown } | undefined }
        | undefined
      const triggers = get('inputTriggers') as
        | { sessionOf(actx: unknown): { toggleSource(source: string, hit: unknown): void } }
        | undefined
      if (!sessions || !triggers || typeof triggers.sessionOf !== 'function') return false

      // scope() 是公开的「借用已 retain 的 session ctx」；拿不到再退回 binding().ctx。
      const scope = typeof sessions.scope === 'function' ? sessions.scope(sessionId) : undefined
      const actx =
        scope ??
        (typeof sessions.binding === 'function' ? sessions.binding(sessionId)?.ctx : undefined)
      if (actx === undefined || actx === null) return false

      const controller = triggers.sessionOf(actx)
      controller.toggleSource('command', {
        trigger: '/',
        query: '',
        quoted: false,
        position: 'leading',
        span: { start: span.start, end: span.end, draftRev: span.draftRev },
      })
      return true
    } catch {
      // 会话未 retain / 服务缺失 / 面板源未注册：交给调用方降级，绝不让点击抛出去。
      return false
    }
  }
}
export function apply(ctx: ClientContext): void {
  ctx.effect(() => ctx.locale.register(NS, { zh, en }), 'dsh-subagent-models: dictionaries')
  const t = ctx.locale.bind(NS) as (key: string) => string
  const openCommandPanel = createCommandPanelOpener(ctx)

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
          openCommandPanel: (span: TokenSpanLike) => openCommandPanel(String(sessionId), span),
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
