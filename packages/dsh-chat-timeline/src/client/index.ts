import type { ClientContext, SettingsScope } from '@deepseek-ai/dsh-client-runtime/client'
// 类型级 import：把各包对 cordis Context / SlotMap 的 declare module 合并拉进本包程序。
// eslint-disable-next-line @typescript-eslint/no-unused-vars -- 类型级 import（构建时被 esbuild 擦除）
import type { LocaleRuntime } from '@deepseek-ai/dsh-client-locale/client'
// eslint-disable-next-line @typescript-eslint/no-unused-vars -- 同上：声明 Context.settingsScope
import type { SettingsScopeBinder } from '@deepseek-ai/dsh-client-ui-settings/client'
// eslint-disable-next-line @typescript-eslint/no-unused-vars -- 同上：声明 SlotMap['settings.plugin.item']
import type { SettingsPluginItemOwnerProps } from '@deepseek-ai/dsh-client-ui-settings-plugins/client'
import { createTimelineWiring } from './wiring.js'
import { TimelineCard } from './TimelineCard.js'
import { NS, en, zh } from './locales.js'
import type { SnapshotLike } from './wiring.js'
import type { ConversationNodeLike } from './timeline-model.js'

export const inject = ['sessions', 'conversation', 'locale', 'settingsScope', 'slots']

export function apply(ctx: ClientContext): void {
  ctx.effect(() => ctx.locale.register(NS, { zh, en }), 'dsh-chat-timeline: dictionaries')
  const t = ctx.locale.bind(NS) as (key: string, params?: Record<string, unknown>) => string
  const scope = ctx.settingsScope.bind({ namespace: NS })

  ctx.effect(() => {
    if (typeof document === 'undefined') return () => {}
    const wiring = createTimelineWiring({
      root: document,
      settingsScope: scope,
      t,
      sessionId: () => ctx.sessions.list.getSnapshot().current,
      subscribeSessions: (listener) => {
        // 会话切换：重置 rail（换挂载点/清状态）。
        const off = ctx.sessions.list.subscribe(() => {
          const prev = ctx.sessions.list.getSnapshot().current
          listener()
          void prev
        })
        return off
      },
      snapshot: () => {
        try {
          const id = ctx.sessions.list.getSnapshot().current
          if (id === undefined) return undefined
          const actx = ctx.sessions.scope(id)
          if (!actx) return undefined
          const session = ctx.sessions.sessionOf(actx)
          if (!session) return undefined
          const snap = session.getSnapshot()
          return {
            nodes: snap.nodes as readonly ConversationNodeLike[],
            chat: snap.chat as SnapshotLike['chat'],
          }
        } catch {
          return undefined
        }
      },
      subscribeSnapshot: (listener) => {
        try {
          const id = ctx.sessions.list.getSnapshot().current
          if (id === undefined) return () => {}
          const actx = ctx.sessions.scope(id)
          if (!actx) return () => {}
          const session = ctx.sessions.sessionOf(actx)
          if (!session) return () => {}
          return session.subscribe(listener)
        } catch {
          return () => {}
        }
      },
      loadOlder: async () => {
        try {
          const id = ctx.sessions.list.getSnapshot().current
          if (id === undefined) return
          const actx = ctx.sessions.scope(id)
          if (!actx) return
          const session = ctx.sessions.sessionOf(actx)
          if (!session) return
          // brief 原为 actx.conversation.loadOlder()（scope 寻址）；AgentContext
          // 无 conversation 类型（需额外依赖 dsh-client-ui-conversation），
          // SessionFace.loadOlder 即同一动词，直接走官方契约。
          await session.loadOlder()
        } catch {
          /* 补页失败静默：跳转保留当前状态 */
        }
      },
    })
    wiring.start()
    return () => wiring.dispose()
  }, 'dsh-chat-timeline: rail wiring')

  ctx.slots.inject('settings.plugin.item', () =>
    ctx.slots.register(
      {
        name: 'settings.plugin.item',
        key: NS,
        locale: NS,
        inject: (): { scope: SettingsScope<unknown>; t: (key: string) => string } => ({
          scope,
          t,
        }),
      },
      TimelineCard,
    ),
  )
}
