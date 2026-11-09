/**
 * dsh-quick-phrases client 半。
 *
 * 入口分成两处官方槽位：
 * - conversation.input.left：工具行星芒按钮（开合面板）；
 * - conversation.input.overlay：面板本体（portal 到 body，避开 composer 裁剪）。
 *
 * 全局快捷键经 ctx.shortcuts.register 注册 id quick-phrases.open：默认不绑定
 * （defaults: {}），用户可在 设置 → 通用设置 → 快捷键 里自行录制。快捷键没有
 * 目标元素，按"最近获得焦点的会话"切换。
 */
import type { Context as ClientContext } from '@deepseek-ai/cordis'
// 类型级 import：拉入各包的 declare module 增强（SlotMap / Context.locale / Context.shortcuts…）
// eslint-disable-next-line @typescript-eslint/no-unused-vars -- 类型级 import：仅用于声明合并
import type { ConversationSlotProps } from '@deepseek-ai/dsh-client-ui-conversation/client'
import type {} from '@deepseek-ai/dsh-client-locale/client'
import type {} from '@deepseek-ai/dsh-client-ui-renderer/client'
// 类型级 import：声明 Context.sessions
import type {} from '@deepseek-ai/dsh-api-session-controller/client'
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
        inject: (sessionId) => ({ bus, sessionId: String(sessionId), t, settings }),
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
      regions: ['editable'],
      modals: [],
      resolve: (context) => {
        if (context.region !== 'editable') return { status: 'pass' }
        const sessionId = bus.active ?? bus.firstSession()
        if (sessionId === undefined) return { status: 'pass' }
        return {
          status: 'handled',
          run: () => {
            bus.setActive(sessionId)
            const trigger = document.querySelector<HTMLElement>('[data-quick-phrases-trigger]')
            bus.toggle(sessionId, trigger?.getBoundingClientRect() ?? null)
          },
        }
      },
    }
    ctx.effect(() => shortcuts.register(command), 'dsh-quick-phrases: shortcut')
  }
}
