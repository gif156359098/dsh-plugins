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
import {
  COMMAND_NAME,
  createCommandSpec,
  installSubagentModelsCommand,
  type CommandUiLike,
  type CommandUiSpecLike,
} from './commands.js'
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

/** 官方 commandUi 运行时里我们要用的两个入口。 */
interface CommandUiRuntimeLike extends CommandUiLike {
  popupFor(actx: unknown): {
    open(command: string, spec: unknown, context: unknown, segment: unknown): void
  }
}

/**
 * 点击图标 = 直接打开「子代理模型」的三动作弹层（二级）。
 *
 * 三级策略，逐级降级：
 * 1. `commandUi.popupFor(actx).open(...)` —— 与「输入 /subagent-models 回车」落到同一个
 *    官方 PopupSelectController，样式与行为完全一致，且不写草稿；
 * 2. `inputTriggers.sessionOf(actx).toggleSource("command", ...)` —— 打开一级斜杠面板，
 *    用户再用上下键选（官方把能力分成 Service/Controller 两层，controller 才在 session scope 上）；
 * 3. 返回 false，由调用方插入命令文本。
 */
function createCommandOpener(ctx: ClientContext, spec: CommandUiSpecLike) {
  const get = (name: string): unknown => {
    try {
      const getter = (ctx as unknown as { get(name: string): unknown }).get
      return getter.call(ctx, name)
    } catch {
      return undefined
    }
  }

  const sessionCtxOf = (sessionId: string): unknown => {
    const sessions = get('sessions') as
      | { scope?(id: string): unknown; binding?(id: string): { ctx?: unknown } | undefined }
      | undefined
    if (!sessions) return undefined
    const scoped = typeof sessions.scope === 'function' ? sessions.scope(sessionId) : undefined
    if (scoped !== undefined && scoped !== null) return scoped
    return typeof sessions.binding === 'function' ? sessions.binding(sessionId)?.ctx : undefined
  }

  /** ① 直接打开官方 popupSelect（二级弹层）。 */
  const openPopup = (actx: unknown, span: TokenSpanLike, sessionId: string): boolean => {
    try {
      const commandUi = get('commandUi') as CommandUiRuntimeLike | undefined
      if (!commandUi || typeof commandUi.popupFor !== 'function') return false
      commandUi.popupFor(actx).open(
        COMMAND_NAME,
        spec,
        { sessionId },
        {
          via: 'menu',
          span: { start: span.start, end: span.end, draftRev: span.draftRev },
        },
      )
      return true
    } catch {
      return false
    }
  }

  /** ② 打开一级斜杠面板（用户再用上下键选）。 */
  const openTriggerMenu = (actx: unknown, span: TokenSpanLike): boolean => {
    try {
      const triggers = get('inputTriggers') as
        | { sessionOf(scope: unknown): { toggleSource(source: string, hit: unknown): void } }
        | undefined
      if (!triggers || typeof triggers.sessionOf !== 'function') return false
      triggers.sessionOf(actx).toggleSource('command', {
        trigger: '/',
        query: '',
        quoted: false,
        position: 'leading',
        span: { start: span.start, end: span.end, draftRev: span.draftRev },
      })
      return true
    } catch {
      return false
    }
  }

  return (sessionId: string, span: TokenSpanLike): boolean => {
    try {
      const actx = sessionCtxOf(sessionId)
      if (actx === undefined || actx === null) return false
      if (openPopup(actx, span, sessionId)) return true
      if (openTriggerMenu(actx, span)) return true
      return false
    } catch {
      return false
    }
  }
}
export function apply(ctx: ClientContext): void {
  ctx.effect(() => ctx.locale.register(NS, { zh, en }), 'dsh-subagent-models: dictionaries')
  const t = ctx.locale.bind(NS) as (key: string) => string
  const openCommandPanel = createCommandOpener(ctx, createCommandSpec(t))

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
