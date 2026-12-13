/**
 * 客户端插件体：用更低 priority 顶替官方三个触点，在它们原有的呈现里补上子智能体的
 * 「模型名 · 推理等级」。
 *
 * 三个触点的遮蔽机制各不相同，全部依赖官方槽位自己的分派规则，不改动官方插件：
 * - conversation.session.panel.section（list，cell = id）：同一 cell 里 priority 最低者渲染，
 *   官方 0、本插件 -20 ⇒ 顶替 subagents 这一节，其余节不受影响；
 * - conversation.session.header.lineage（single）：同一 cell 里 priority 最低者渲染，同样 -20；
 * - conversation.composer（chain）：按 priority 升序逐个 select、首个非 null 当选，官方 -10、
 *   本插件 -20 ⇒ 同样的只读判据下本插件先当选。
 *
 * 顶替意味着要自己提供官方 section 用到的业务面（打开子会话、侧栏打开、读取目录、折叠 store），
 * 这些动作都只是对同一批 ctx 服务的调用，逻辑照抄官方注册代码。
 */
import type { Context as ClientContext } from '@deepseek-ai/cordis'
import type {} from '@deepseek-ai/dsh-api-settings-controller/remote'
import type { SubagentAddress } from '@deepseek-ai/dsh-subagent/client'
import type { SessionId } from '@deepseek-ai/dsh-session/types'
import type { ComposerChainProps } from '@deepseek-ai/dsh-client-ui-conversation/client'
import type {} from '@deepseek-ai/dsh-client-locale/client'
import type {} from '@deepseek-ai/dsh-client-ui-renderer/client'
import type {} from '@deepseek-ai/dsh-client-ui-session/client'
import type {} from '@deepseek-ai/dsh-client-ui-sidebar-right/client'
import type {} from '@deepseek-ai/dsh-client-ui-workspace/client'
import type {} from '@deepseek-ai/dsh-token-meter/client'
import type {} from '@deepseek-ai/dsh-client-ui-session-panel/client'
import { en, NS, zh, type SubagentInfoKey } from './locales.js'
import { createModelLabelStore } from './model-label.js'
import { createSubagentsSectionStore } from './subagents-store.js'
import { SubagentInfoSection, type SubagentInfoInjected } from './SubagentInfoSection.js'
import { SubagentInfoLineage } from './SubagentInfoLineage.js'
import { SubagentInfoComposer, type SubagentReadOnlyMatch } from './ReadOnlyComposer.js'

declare module '@deepseek-ai/dsh-client-ui-slots' {
  interface LocaleNamespaceMap {
    /** 子智能体信息插件的文案。 */
    subagentInfo: SubagentInfoKey
  }
}

/**
 * 依赖的客户端服务。标准 props 里的 useSessions 提供树与切换器渲染用的会话列表，
 * remote.models 提供模型目录（友好模型名与推理等级名）。
 */
export const inject = [
  'sessions',
  'uiWorkspace',
  'slots',
  'locale',
  'sidebarRight',
  'remote',
  'remote.models',
]

/** 右侧边栏里子智能体会话标签页的资源地址前缀（官方 SUBAGENT_CHAT_ADDRESS）。 */
const SUBAGENT_CHAT_ADDRESS = 'dsh-resource://subagentchat/session/'

/**
 * 把一条子智能体地址拼成右侧边栏的资源地址。
 * @param address - 持久的直接父级子智能体地址。
 * @returns 侧栏可打开的资源地址。
 */
function subagentChatAddress(address: SubagentAddress): string {
  const query = new URLSearchParams({
    parent: address.parentSessionId,
    mode: address.mode,
  })
  return SUBAGENT_CHAT_ADDRESS + encodeURIComponent(address.childSessionId) + '?' + query
}

/**
 * 子会话的续聊模式不允许人工输入时，由本插件接管输入框。
 * @param owner - 输入框链的所有者值。
 * @returns 只读原因；可以正常输入时 null。
 */
function selectReadOnlySubagent(owner: ComposerChainProps): SubagentReadOnlyMatch | null {
  const subagent = owner.session?.subagent
  if (subagent === undefined || subagent === null) return null
  if (subagent.address.mode === 'unknown') return { reason: 'unknown' }
  if (subagent.address.mode === 'one-shot') return { reason: 'one-shot' }
  return null
}

/**
 * 客户端插件体：注册文案、共享模型目录与三个顶替注册。
 * @param ctx - 客户端根上下文。
 */
export function apply(ctx: ClientContext): void {
  ctx.effect(() => ctx.locale.register(NS, { zh, en }), 'dsh-subagent-info: dictionaries')
  const t = ctx.locale.bind(NS)

  // Host 模型目录只在首次渲染时读一次；读到之前模型行退回原始 id，读到后自动升级为友好名。
  const modelLabels = createModelLabelStore(async () => {
    const response = await ctx.remote.models.catalog()
    if (!response.ok) throw new Error(response.error.code + ': ' + response.error.message)
    return response.value
  })

  const catalogActions = (): SubagentInfoInjected => ({
    modelLabels,
    openChild(address: SubagentAddress) {
      ctx.uiWorkspace.openSession(address)
    },
    openChildAside(address: SubagentAddress) {
      ctx.sidebarRight.openResource(subagentChatAddress(address), {
        kind: 'subagentchat',
        preferNewPane: true,
      })
    },
    async prepareCatalog(parentSessionId: SessionId) {
      await ctx.sessions.refreshProjections(parentSessionId)
      const parent = ctx.sessions.list.getSnapshot().projectionsBySession[parentSessionId]
      if (parent?.state !== 'ready') return
      for (const entry of parent.values.subagentCatalog ?? []) {
        if (entry.mode === 'external') continue
        const state = ctx.sessions.list.getSnapshot()
        if (
          state.byId[entry.id]?.formatStatus === 'migration-required' ||
          state.projectionsBySession[entry.id]?.state === 'migration-required' ||
          state.projectionsBySession[entry.id]?.state === 'error'
        )
          continue
        await ctx.sessions.refreshProjections(entry.id)
      }
    },
    refreshProjection(parentSessionId: SessionId) {
      void ctx.sessions.refreshProjections(parentSessionId)
    },
  })

  ctx.slots.inject('conversation.session.header.lineage', () =>
    ctx.slots.register(
      {
        name: 'conversation.session.header.lineage',
        // 官方在默认 priority 0；-20 让本插件顶替它。
        priority: -20,
        locale: NS,
        inject: catalogActions,
      },
      SubagentInfoLineage,
    ),
  )

  ctx.slots.inject('conversation.session.panel.section', () =>
    ctx.slots.register(
      {
        name: 'conversation.session.panel.section',
        id: 'subagents',
        // 与官方同序：在变更请求（100）之后、共享任务（250）之前。
        order: 200,
        // 官方 0，本插件 -20：同一 cell 里 priority 最低者渲染。
        priority: -20,
        label: () => t('section.title'),
        locale: NS,
        store: createSubagentsSectionStore(),
        inject: catalogActions,
      },
      SubagentInfoSection,
    ),
  )

  ctx.slots.inject('conversation.composer', () =>
    ctx.slots.register(
      {
        name: 'conversation.composer',
        // 官方 -10；chain 按 priority 升序尝试 select，-20 先试本插件。
        priority: -20,
        locale: NS,
        inject: catalogActions,
        select: selectReadOnlySubagent,
      },
      SubagentInfoComposer,
    ),
  )
}
