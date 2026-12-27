/**
 * dsh-model-seat client 半：遮蔽官方 `conversation.input.model` 座位，
 * 用「模型按钮 + 推理等级滑块 + 团队协作开关」替换官方的三段式下拉。
 *
 * 遮蔽方式：single 槽位按 cell 取 priority 最低的注册（官方 ModelSelect 不设
 * priority=0，experimental-liveshare 的 ViewerModelSeat 用 -10），故本插件取 -20。
 *
 * 数据面不新建：模型目录/当前选择/切换全部走官方的 ctx.modelDirectories，
 * 与 /model 弹窗共享同一份会话状态；团队协作走 remote.agentTeams。
 */
import type { Context as ClientContext } from '@deepseek-ai/cordis'
import type { ConfigForm } from '@deepseek-ai/dsh-client-ui-settings/client'
import { createSnapshotStore } from '@deepseek-ai/dsh-client-store'
// 类型级 import：拉入 SlotMap['conversation.input.model'] 与会话标准 props
import type {} from '@deepseek-ai/dsh-client-ui-conversation/client'
import type {} from '@deepseek-ai/dsh-client-ui-session/client'
import type {} from '@deepseek-ai/dsh-client-ui-renderer/client'
import type {} from '@deepseek-ai/dsh-client-locale/client'
// 类型级 import：声明 Context.sessions 与 Context.remote
import type {} from '@deepseek-ai/dsh-api-session-controller/client'
// 类型级 import：声明 Context.modelDirectories（与 /model 弹窗共享的目录服务）
import type {} from '@deepseek-ai/dsh-client-ui-model-selection/client'
// 类型级 import：声明 SlotMap['plugins.bundle.config']（侧栏「插件」页的组合包配置落点）
import type {} from '@deepseek-ai/dsh-client-ui-plugin-manager/client'
import type { SessionId } from '@deepseek-ai/dsh-session/types'
import { NS, en, zh, type ModelSeatKey } from './locales.js'
import { ModelSeat, type ModelSeatInjected } from './ModelSeat.js'
import {
  DEFAULT_ORDER,
  SETTINGS_NAMESPACE,
  normalizeOrder,
  sameOrder,
  type SeatOrder,
} from './order.js'
import { SeatCard } from './SeatCard.js'
import {
  installCommandFallbacks,
  type AgentTeamsRemoteLike,
  type CommandUiLike,
  type ModelDirectoriesLike,
  type SessionsLike,
} from './commands.js'
import { TEAM_UNAVAILABLE } from './types.js'

declare module '@deepseek-ai/dsh-client-ui-slots' {
  interface LocaleNamespaceMap {
    /** 模型座椅的文案。 */
    'dsh-model-seat': ModelSeatKey
  }
}

/** 团队协作远端面（官方 agent-team 插件提供；缺失时开关整段不渲染）。 */
interface AgentTeamsRemote {
  setEnabled: (
    sessionId: SessionId,
    enabled: boolean,
  ) => Promise<{ ok: boolean; error?: { message: string } }>
}

/**
 * 浏览器半的激活门：座椅与文案是全部功能，额外要求设置服务（配置中心的顺序）。
 *
 * `configForms` 由官方 dsh-client-ui-settings 提供，0.2.2-rc.5 起是客户端标准服务；
 * 少了它宁可整段不激活，也不要渲染一个「保存按钮点了没反应」的配置卡片。
 */
export const inject = ['slots', 'locale', 'configForms']

/**
 * 注册座椅遮蔽项与文案。
 * @param ctx - 客户端 Context。
 */
export function apply(ctx: ClientContext): void {
  ctx.effect(() => ctx.locale.register(NS, { zh, en }), 'dsh-model-seat: dictionaries')
  /**
   * 配置中心：三个控件的顺序存在 host 设置里（一份 profile 一份顺序）。
   *
   * 设置未就绪（loading / unavailable）时保持默认序——座椅照常渲染，只是暂时
   * 不能改顺序；坏值一律经 `normalizeOrder()` 自愈，绝不把非法值带进渲染。
   */
  const form = ctx.configForms.get<{ order?: string[] }>(SETTINGS_NAMESPACE)
  const order = createSnapshotStore<SeatOrder>([...DEFAULT_ORDER])
  const syncOrder = (): void => {
    const snapshot = form.getSnapshot()
    if (snapshot.status !== 'ready') return
    const next = normalizeOrder(snapshot.value?.order)
    if (!sameOrder(order.getSnapshot(), next)) order.set(next)
  }
  syncOrder()
  ctx.effect(() => form.subscribe(syncOrder), 'dsh-model-seat: order sync')
  /** 官方团队协作远端面；只有 `remote:agentTeams` 这一层 inject 激活后才有值。 */
  let teamRemote: { agentTeams?: AgentTeamsRemote } | undefined
  // sessions / remote 也必须在这一个 inject 作用域里解析：本包 manifest 没有声明
  // @deepseek-ai/dsh-api-session-controller 的加载顺序，根 ctx 不会自带 sessions。
  ctx.inject(['slots', 'modelDirectories', 'sessions', 'remote'], (scope) => {
    // `remote:agentTeams` 是**关联服务名**：cordis 按冒号关联名独立注入，只注入 `remote`
    // 会在读取 `scope.remote.agentTeams` 时抛
    // `cannot get property "remote:agentTeams" without inject`（2026-11-29 真机事故）。
    // 单独一层 inject：官方没装 agent-team 时这层不激活，座椅与开关照常渲染（开关的投影也来自官方）。
    scope.inject(['remote:agentTeams'], (teamScope) => {
      teamRemote = teamScope.remote as { agentTeams?: AgentTeamsRemote }
      return () => {
        teamRemote = undefined
      }
    })
    scope.slots.inject('conversation.input.model', () =>
      scope.slots.register(
        {
          name: 'conversation.input.model',
          locale: NS,
          // 遮蔽而不是并列：single 槽位同一 cell 只渲染 priority 最低的一项。
          priority: -20,
          inject: (sessionId): ModelSeatInjected => {
            const sessions = scope.sessions
            const address = sessions.subagentAddress(sessionId)
            // 与官方 modelSelectable 同一判据：可继续的子智能体能换模型；一次性/未知模式只读。
            const available = address === undefined || address.mode === 'continuable'
            let directory: ModelSeatInjected['directory']
            try {
              directory = scope.modelDirectories.directoryFor(sessionId).store
            } catch {
              // 未知/已销毁的会话：不渲染座椅，让官方 UI 兜底。
              directory = undefined
            }
            return {
              available: available && directory !== undefined,
              directory,
              order,
              load: () => {
                if (!available) return
                try {
                  void scope.modelDirectories
                    .directoryFor(sessionId)
                    .load()
                    .catch(() => {
                      /* 目录 store 自会记录错误 */
                    })
                } catch {
                  /* 会话已销毁 */
                }
              },
              select: (selection) => {
                if (!available) return Promise.resolve(undefined)
                try {
                  return scope.modelDirectories.directoryFor(sessionId).select(selection)
                } catch {
                  return Promise.resolve(undefined)
                }
              },
              selectTeamMode: async (enabled) => {
                // 通过父对象取值再调用，方法里的 this 才指向官方远端面本身。
                const teams = teamRemote?.agentTeams
                if (teams === undefined) return TEAM_UNAVAILABLE
                const response = await teams.setEnabled(sessionId, enabled)
                return response.ok ? null : (response.error?.message ?? 'unknown error')
              },
            }
          },
        },
        ModelSeat,
      ),
    )
  })

  /**
   * 命令补齐：模型 / 推理等级 / 团队协作三条斜杠命令。
   *
   * 走**客户端贡献**而不是 host 命令：host 命令描述符没有 icon 字段，菜单图标是官方
   * presentation.ts 按第一方 definitionId 硬编码的；只有客户端贡献能带图标与本地化 label
   * （官方 /file、/model 同款）。检测也在这里做：官方已有客户端贡献 → register 抛
   * duplicate 被吞掉让位；官方 host 命令 → 拉会话目录三通道判定后让位。
   *
   * 单独一层 inject：commandUi / remote:commands 缺失只让命令缺席，座位照常渲染。
   */
  ctx.inject(
    ['commandUi', 'sessions', 'modelDirectories', 'remote', 'remote:commands'],
    (scope) => {
      // remote:agentTeams 是关联服务名，必须单独注入才能读 scope.remote.agentTeams。
      let agentTeams: AgentTeamsRemoteLike | undefined
      scope.inject(['remote:agentTeams'], (teamScope) => {
        agentTeams = (teamScope.remote as unknown as { agentTeams?: AgentTeamsRemoteLike })
          .agentTeams
        return () => {
          agentTeams = undefined
        }
      })
      const t = scope.locale.bind(NS) as unknown as (
        key: string,
        params?: Record<string, unknown>,
      ) => string
      void installCommandFallbacks({
        commandUi: scope.get('commandUi') as unknown as CommandUiLike,
        sessions: scope.get('sessions') as unknown as SessionsLike,
        directories: scope.get('modelDirectories') as unknown as ModelDirectoriesLike,
        catalog: scope.remote.commands,
        agentTeams: () => agentTeams,
        sessionIds: () => {
          const list = (
            scope.get('sessions') as unknown as {
              list?: { getSnapshot(): { ids?: readonly SessionId[] } }
            }
          ).list
          return list?.getSnapshot()?.ids ?? []
        },
        onSessionsChange: (listener) => {
          const list = (
            scope.get('sessions') as unknown as {
              list?: { subscribe(fn: () => void): () => void }
            }
          ).list
          list?.subscribe(listener)
        },
        t,
        onCommandsChange: (listener) => scope.remote.$on('commands/change', listener),
      }).then((installed) => {
        // 一条 info：排障时一眼看出「注入是否满足 / 哪条让位了」。
        console.info(
          '[dsh-model-seat] command fallbacks: ' +
            installed.map((entry) => '/' + entry.name + '=' + entry.outcome).join(', '),
        )
      })
    },
  )

  // 配置卡片：注册进侧栏「插件」页的组合包配置槽位。
  // **key = 组合包名**（profile 的 dsh.profile.bundles 里用的那个），
  // 不是设置 namespace——两者恰好不同源，不能互相推导。
  ctx.slots.inject('plugins.bundle.config', () =>
    ctx.slots.register(
      {
        name: 'plugins.bundle.config',
        key: '@sb156359098/dsh-model-seat',
        locale: NS,
        // 显式返回注解：无上下文字面量类型时对象字面量会被拓宽成 string，
        // 注册表就推断不出 SeatCard 的 props（turn-status 踩过同一个坑）。
        inject: (): {
          scope: ConfigForm<unknown>
          t: (key: string, params?: Record<string, unknown>) => string
        } => ({
          scope: form,
          t: ctx.locale.bind(NS) as (key: string, params?: Record<string, unknown>) => string,
        }),
      },
      SeatCard,
    ),
  )
}
