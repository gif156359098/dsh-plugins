import type { Context as ClientContext } from '@deepseek-ai/cordis'
import type { SettingsScope } from '@deepseek-ai/dsh-client-ui-settings/client'
// 类型级 import：把各包对 cordis Context / SlotMap 的 declare module 合并拉进本包程序。
// eslint-disable-next-line @typescript-eslint/no-unused-vars -- 类型级 import（构建时被 esbuild 擦除）
import type { LocaleRuntime } from '@deepseek-ai/dsh-client-locale/client'
// 类型级 import：0.1.2-alpha.2 起 ctx.slots 声明由 dsh-client-ui-renderer/client 提供（替代原 dsh-client-runtime）
import type {} from '@deepseek-ai/dsh-client-ui-renderer/client'
// 同上：ctx.sessions 声明由 dsh-api-session-controller/client 提供
import type {} from '@deepseek-ai/dsh-api-session-controller/client'
// eslint-disable-next-line @typescript-eslint/no-unused-vars -- 同上：声明 Context.settingsScope
import type { SettingsScopeBinder } from '@deepseek-ai/dsh-client-ui-settings/client'
// eslint-disable-next-line @typescript-eslint/no-unused-vars -- 同上：声明 SlotMap['settings.plugin.item']
import type { SettingsPluginItemOwnerProps } from '@deepseek-ai/dsh-client-ui-settings-plugins/client'
import { createTimelineWiring } from './wiring.js'
import { TimelineCard } from './TimelineCard.js'
import { NS, en, zh } from './locales.js'
import { PROJECTION_KEY } from './projection-types.js'
import type { SnapshotLike } from './wiring.js'
import type { ConversationNodeLike } from './timeline-model.js'

export const inject = ['sessions', 'conversation', 'locale', 'settingsScope', 'slots']

/**
 * 订阅会话列表，仅当 current 会话 id 变化时触发 listener。
 * 会话列表快照会因**任何**会话的活动而更新（其它会话流式输出时
 * updatedAt/running 位持续变化）——若无条件触发，其它会话活动会反复
 * 重置当前 rail（teardown + 全量重建），造成闪烁。
 */
export function subscribeOnCurrentChange(
  getCurrent: () => string | undefined,
  subscribe: (listener: () => void) => () => void,
  listener: () => void,
): () => void {
  let last = getCurrent()
  return subscribe(() => {
    const next = getCurrent()
    if (next !== last) {
      last = next
      listener()
    }
  })
}

/**
 * client 侧会话服务形状（防御式读取）。注意：host 类型包（dsh-session 等）
 * 的 `declare module` 会在 skipLibCheck 下覆盖 `Context.sessions` 的 client
 * 类型声明，故此处显式断言为运行时实际形状（dsh-client-runtime 对象层）。
 */
interface ClientSessionsLike {
  list: {
    getSnapshot(): { current?: string }
    subscribe(listener: () => void): () => void
  }
  scope(id: string): unknown
  sessionOf(actx: unknown):
    | {
        getSnapshot(): {
          nodes: readonly unknown[]
          chat?: unknown
          hasMore?: boolean
          loadingOlder?: boolean
        }
        projections: {
          faceOf(key: string): {
            getSnapshot(): unknown
            subscribe(listener: () => void): () => void
          }
        }
        subscribe(listener: () => void): () => void
        loadOlder(): Promise<void>
      }
    | undefined
}

export function apply(ctx: ClientContext): void {
  ctx.effect(() => ctx.locale.register(NS, { zh, en }), 'dsh-chat-timeline: dictionaries')
  const t = ctx.locale.bind(NS) as (key: string, params?: Record<string, unknown>) => string
  const scope = ctx.settingsScope.bind({ namespace: NS })
  const sessions = ctx.sessions as unknown as ClientSessionsLike

  ctx.effect(() => {
    if (typeof document === 'undefined') return () => {}
    const wiring = createTimelineWiring({
      root: document,
      settingsScope: scope,
      t,
      sessionId: () => sessions.list.getSnapshot().current,
      subscribeSessions: (listener) =>
        // 只把「当前会话切换」当作会话变化：其它会话活动（列表摘要更新）
        // 不重置当前 rail，避免跨会话刷新闪烁
        subscribeOnCurrentChange(
          () => sessions.list.getSnapshot().current,
          (l) => sessions.list.subscribe(l),
          listener,
        ),
      snapshot: () => {
        try {
          const id = sessions.list.getSnapshot().current
          if (id === undefined) return undefined
          const actx = sessions.scope(id)
          if (!actx) return undefined
          const session = sessions.sessionOf(actx)
          if (!session) return undefined
          const snap = session.getSnapshot()
          return {
            nodes: snap.nodes as readonly ConversationNodeLike[],
            chat: snap.chat as SnapshotLike['chat'],
            hasMore: snap.hasMore,
            loadingOlder: snap.loadingOlder,
          }
        } catch {
          return undefined
        }
      },
      // 会话投影（host 全会话消息索引）：client 只持有 finished whole value
      //（faceOf 返回 identity-stable 可订阅源，缺席时快照为 undefined）。
      projection: {
        getSnapshot: () => {
          try {
            const id = sessions.list.getSnapshot().current
            if (id === undefined) return undefined
            const actx = sessions.scope(id)
            if (!actx) return undefined
            const session = sessions.sessionOf(actx)
            if (!session) return undefined
            return session.projections.faceOf(PROJECTION_KEY).getSnapshot()
          } catch {
            return undefined
          }
        },
        subscribe: (listener) => {
          try {
            const id = sessions.list.getSnapshot().current
            if (id === undefined) return () => {}
            const actx = sessions.scope(id)
            if (!actx) return () => {}
            const session = sessions.sessionOf(actx)
            if (!session) return () => {}
            return session.projections.faceOf(PROJECTION_KEY).subscribe(listener)
          } catch {
            return () => {}
          }
        },
      },
      subscribeSnapshot: (listener) => {
        try {
          const id = sessions.list.getSnapshot().current
          if (id === undefined) return () => {}
          const actx = sessions.scope(id)
          if (!actx) return () => {}
          const session = sessions.sessionOf(actx)
          if (!session) return () => {}
          return session.subscribe(listener)
        } catch {
          return () => {}
        }
      },
      loadOlder: async () => {
        try {
          const id = sessions.list.getSnapshot().current
          if (id === undefined) return
          const actx = sessions.scope(id)
          if (!actx) return
          const session = sessions.sessionOf(actx)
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
