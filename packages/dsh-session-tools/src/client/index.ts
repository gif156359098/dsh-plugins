import type { Context as ClientContext } from '@deepseek-ai/cordis'
// 类型级 import：把各包对 cordis Context / SlotMap 的 declare module 增强拉进本包程序。
// ctx.sessions ← dsh-api-session-controller；ctx.locale ← dsh-client-locale；
// ctx.slots ← dsh-client-ui-renderer；SlotMap['sidebar.workspaces.session.menu.item']
// ← dsh-client-ui-workspace（该 list slot 的声明方）。缺任一条，对应属性或槽名编译失败。
import type {} from '@deepseek-ai/dsh-api-session-controller/client'
import type {} from '@deepseek-ai/dsh-client-locale/client'
import type {} from '@deepseek-ai/dsh-client-ui-renderer/client'
import type {} from '@deepseek-ai/dsh-client-ui-workspace/client'
import {
  AiRenameMenuItem,
  type AiRenameInjected,
  type SessionListStateLike,
} from './AiRenameMenuItem.js'
import { createActions } from './actions.js'
import { createSessionToolsApi } from './api.js'
import { NS, en, zh } from './locales.js'
import { showToast } from './toast.js'

export const inject = ['slots', 'locale', 'sessions']

/**
 * ctx.sessions 的 duck-typed 最小面。真实运行面是 dsh-api-session-controller 的
 * ISessions（list 是 ObservableSnapshot、binding 懒创建），但本包 host 侧
 * import '@deepseek-ai/dsh-session' 会把其旧 host 面 `Context.sessions: SessionStore`
 * 合并进同一 tsc 程序——两个 declare module 同名属性在 skipLibCheck 下静默冲突且
 * SessionStore 胜出。与 dsh-desktop client（已归档）同模式：绕开冲突、运行不受影响。
 */
interface ClientSessionsLike {
  readonly list: {
    getSnapshot(): SessionListStateLike
    subscribe(listener: () => void): () => void
  }
  binding(sessionId: string): { session: { rename(title: string): Promise<unknown> } } | undefined
}

export function apply(ctx: ClientContext): void {
  // 运行时自检标记（诊断用）：apply 正常进入即置位
  document.documentElement?.setAttribute('data-dst-loaded', '1')
  ctx.effect(() => ctx.locale.register(NS, { zh, en }), 'dsh-session-tools: dictionaries')
  // 本插件命名空间 t（菜单文案与 toast 均由它出）。
  const t = ctx.locale.bind(NS) as (key: string, params?: Record<string, unknown>) => string
  const sessions = ctx.sessions as unknown as ClientSessionsLike

  const api = createSessionToolsApi()
  const actions = createActions({
    api,
    binding: (sessionId: string) => {
      const bound = sessions.binding(sessionId)
      return bound === undefined ? undefined : { session: bound.session }
    },
  })

  /**
   * 会话行「AI 重命名」：生成标题（toast 提示中）→ 官方 session.rename 落库
   * （live/resume/投影刷新全由官方承担）；失败 toast 展示错误原文。
   */
  const onAiRename = (sessionId: string): void => {
    void (async () => {
      showToast(document, t('rename.generating'), 'info')
      try {
        await actions.aiRename(sessionId)
        showToast(document, t('rename.done'), 'info')
      } catch (error) {
        const message =
          error instanceof Error && error.message !== '' ? error.message : t('error.unknown')
        showToast(document, message, 'error')
      }
    })()
  }

  // 官方 0.1.7-alpha.1 起的正式会话行菜单扩展点（list slot）。官方自带项与第三方
  // entry 走完全同一条注册路径，按 order 升序排：pin 100 / rename 200 / fork 300 /
  // archive 400。本项 order 250 —— 落在官方「重命名」与「分叉会话」之间，理由见组件文件头。
  //
  // 降级语义：ctx.slots.inject 在 slot 未被声明时**不执行 callback、也不抛错**
  // （ui-renderer registry.inject：声明已存在则同步执行，否则等声明提交后再执行）。
  // 即低于 0.1.7-alpha.1 的 DSH 上本项静默缺席，官方菜单不受任何影响。
  ctx.slots.inject('sidebar.workspaces.session.menu.item', () => {
    const dispose = ctx.slots.register(
      {
        name: 'sidebar.workspaces.session.menu.item',
        // 包命名空间化的 id（官方契约要求）：避免与自带项 pin/rename/fork/archive 撞 cell
        // ——list slot 的 cell 就是 id，同 id 同 priority 注册会抛「已被占用」。
        id: 'dsh-session-tools:ai-rename',
        order: 250,
        locale: NS,
        // 显式返回注解：无上下文字面量类型时对象字面量会被拓宽，locale 席位推断丢失。
        inject: (): AiRenameInjected => ({
          // list 是 ObservableSnapshot：注册为 hooks 源后，组件侧以
          // useSessions(selector) 响应式读，而不是在注册时冻结快照。
          hooks: { sessions: sessions.list },
          rename: onAiRename,
        }),
      },
      AiRenameMenuItem,
    )
    // 运行时自检标记（诊断用）：entry 已随 slot 声明注册完成。探针据此断言「官方槽真的
    // 存在且本插件挂上了」——槽未被声明时 inject 的回调根本不执行，标记不会出现。
    document.documentElement?.setAttribute('data-dst-menu-item', '1')
    return () => {
      document.documentElement?.removeAttribute('data-dst-menu-item')
      dispose()
    }
  })
}
