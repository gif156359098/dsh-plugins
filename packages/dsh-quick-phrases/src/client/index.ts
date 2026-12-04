/**
 * dsh-quick-phrases client 半。
 *
 * 入口分成两处官方槽位：
 * - conversation.input.left：工具行星芒按钮（开合面板）；
 * - conversation.input.overlay：面板本体（portal 到 body，避开 composer 裁剪）。
 *
 * 全局快捷键经 ctx.shortcuts.register 注册 id quick-phrases.open：默认不绑定
 * （defaults: {}），用户可在 设置 → 通用设置 → 快捷键 里自行录制。
 *
 * 快捷键没有目标元素：官方 keyboard 适配器只在焦点落进 input/textarea/select/
 * contenteditable 时把 region 判成 'editable'，焦点在对话正文或页面任意处一律是
 * 'page'。旧实现只声明 regions: ['editable'] 并硬判 region !== 'editable' 就 pass，
 * 于是「必须先点一下输入框才能用快捷键」。现在两种 region 都接，只在 terminal
 * 让路（终端有自己的按键语义）。
 *
 * 目标会话也不再依赖 composer 的 focusin：优先当前主视图会话
 * （target-session.ts 的 currentSessionId），再退到最近获得焦点的会话。
 */
import type { Context as ClientContext } from '@deepseek-ai/cordis'
// 类型级 import：拉入各包的 declare module 增强（SlotMap / Context.locale / Context.shortcuts…）
// eslint-disable-next-line @typescript-eslint/no-unused-vars -- 类型级 import：仅用于声明合并
import type { ConversationSlotProps } from '@deepseek-ai/dsh-client-ui-conversation/client'
import type {} from '@deepseek-ai/dsh-client-locale/client'
import type {} from '@deepseek-ai/dsh-client-ui-renderer/client'
// 类型级 import：声明 Context.sessions 与 SessionListState
import type {} from '@deepseek-ai/dsh-api-session-controller/client'
import type { SessionListState } from '@deepseek-ai/dsh-api-session-controller/client'
import type { SessionId } from '@deepseek-ai/dsh-session/types'
import type { ConfigForm } from '@deepseek-ai/dsh-client-ui-settings/client'
// 类型级 import：声明 SlotMap['plugins.bundle.config']
import type {} from '@deepseek-ai/dsh-client-ui-plugin-manager/client'
// 类型级 import：声明 Context.shortcuts 与 ShortcutCommand
import type { ShortcutCommand } from '@deepseek-ai/dsh-client-shortcuts/client'
import { NS, en, zh } from './locales.js'
import { PhrasePanelBus } from './panel-bus.js'
import { PhraseButton } from './PhraseButton.jsx'
import { PhrasePanel } from './PhrasePanel.jsx'
import { SettingsCard } from './SettingsCard.jsx'
import { SETTINGS_NAMESPACE } from './settings.js'
import { createComposerCaretMemory } from './caret-memory.js'
import { currentSessionId, pickTargetSession } from './target-session.js'

export const inject = [
  'sessions',
  'conversation',
  'locale',
  'slots',
  'uiConversation',
  'configForms',
  'shortcuts',
]

export function apply(ctx: ClientContext): void {
  ctx.effect(() => ctx.locale.register(NS, { zh, en }), 'dsh-quick-phrases: dictionaries')
  const t = ctx.locale.bind(NS) as (key: string) => string
  const bus = new PhrasePanelBus()
  const settings = ctx.configForms.get<unknown>(SETTINGS_NAMESPACE)

  /** 当前主视图会话 id（每次现取，不缓存）。 */
  function currentSession(): string | undefined {
    try {
      const state = ctx.sessions.list.getSnapshot() as SessionListState | undefined
      return currentSessionId(state)
    } catch {
      return undefined
    }
  }

  const caretMemory = createComposerCaretMemory()
  ctx.effect(() => caretMemory.attach(), 'dsh-quick-phrases: caret memory')

  /**
   * 把键盘交还给 composer，并保留它上次持有的 caret。
   *
   * 两步，缺一不可（顺序也不能换）：
   * 1. 先把打开面板前记下的 DOM Range 放回去（caret-memory.ts）——面板抢焦点期间
   *    Lexical 内部的 selection 会被夹到 0，只靠第 2 步只能落到开头；
   * 2. 再走官方 SessionInput.focus()：它 focus Lexical 的 rootElement 并调
   *    editor.focus()，此时 selection 非空 ⇒ `$setSelection(selection.clone())`
   *    保留位置。裸 DOM `el.focus()` 与 Lexical 内部选区失配，浏览器会把 caret
   *    落到输入框开头——这是「Esc 关闭面板后光标跑到开头」的原始根因。
   */
  function focusComposer(sessionId: string): void {
    caretMemory.restore()
    try {
      const actx = ctx.sessions.scope(sessionId as SessionId)
      if (actx !== undefined) {
        ctx.conversation.input.for(actx).focus()
        return
      }
    } catch {
      // 会话作用域已释放：退回 DOM 兜底（至少把键盘还给输入框）。
    }
    const el = document.querySelector<HTMLElement>(
      '[data-composer-seat] [contenteditable="true"], [data-composer-seat] textarea',
    )
    el?.focus()
  }

  ctx.slots.inject('conversation.input.left', () =>
    ctx.slots.register(
      {
        name: 'conversation.input.left',
        id: 'dsh-quick-phrases',
        // 排在 dsh-input-history（order 10）之前：它的历史导航徽标即使隐藏也用
        // visibility 保留了 60px 占位（防 CLS），排在其后会与「访问模式」之间
        // 多出一段 60px + 两个 12px gap 的空白，看起来像间距失控。
        order: 5,
        locale: NS,
        inject: (sessionId) => ({ bus, sessionId: String(sessionId), t }),
      },
      PhraseButton,
    ),
  )

  ctx.slots.inject('conversation.input.overlay', () =>
    ctx.slots.register(
      {
        name: 'conversation.input.overlay',
        id: 'dsh-quick-phrases',
        order: 20,
        locale: NS,
        inject: (sessionId) => ({
          bus,
          sessionId: String(sessionId),
          t,
          settings,
          // 面板打开前记下 composer caret、关闭时把键盘连 caret 一起还回去；
          // 由入口注入，避免面板自己去猜会话作用域。
          rememberCaret: () => caretMemory.remember(),
          focusComposer: () => focusComposer(String(sessionId)),
        }),
      },
      PhrasePanel,
    ),
  )

  ctx.slots.inject('plugins.bundle.config', () =>
    ctx.slots.register(
      {
        name: 'plugins.bundle.config',
        key: '@gif156359098/dsh-quick-phrases',
        locale: NS,
        inject: (): {
          scope: ConfigForm<unknown>
          settings: ConfigForm<unknown>
          t: (key: string) => string
        } => ({
          scope: settings,
          settings,
          t,
        }),
      },
      SettingsCard,
    ),
  )

  const shortcuts = ctx.shortcuts
  if (shortcuts !== undefined) {
    const command: ShortcutCommand = {
      id: 'quick-phrases.open' as ShortcutCommand['id'],
      label: () => t('shortcut.open'),
      aliases: ['quick-phrases'],
      defaults: {},
      // page：焦点在对话正文/页面任意处（官方只会给 editable/terminal/page 三种）；
      // editable：焦点在输入框里（保留旧行为）。
      regions: ['page', 'editable'],
      modals: [],
      resolve: (context) => {
        if (context.region === 'terminal') return { status: 'pass' }
        const sessionId = pickTargetSession({
          current: currentSession(),
          active: bus.active,
          first: bus.firstSession(),
        })
        if (sessionId === undefined) return { status: 'pass' }
        return {
          status: 'handled',
          run: () => {
            bus.setActive(sessionId)
            // 已经开着就关掉：此时焦点在面板搜索框里，面板一卸载焦点会掉到 body，
            // 所以关闭后同样要把键盘还给 composer。
            if (bus.get(sessionId).open) {
              bus.set(sessionId, false)
              setTimeout(() => focusComposer(sessionId), 0)
              return
            }
            const trigger = document.querySelector<HTMLElement>('[data-quick-phrases-trigger]')
            bus.toggle(sessionId, trigger?.getBoundingClientRect() ?? null)
          },
        }
      },
    }
    ctx.effect(() => shortcuts.register(command), 'dsh-quick-phrases: shortcut')
  }
}
