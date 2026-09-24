import type { Context as ClientContext } from '@deepseek-ai/cordis'
// 官方 Session id 品牌类型：ctx.sessions.binding / ctx.workspaces.archiveSession 的参数域
import type { SessionId } from '@deepseek-ai/dsh-session/types'
// 类型级 import：把各包对 cordis Context 的 declare module 增强拉进本包程序。
// ctx.sessions ← dsh-api-session-controller；ctx.workspaces ← dsh-api-workspace-controller；
// ctx.locale ← dsh-client-locale。删除会使上述 ctx.* 属性类型检查失败
// （dsh-turn-fold / dsh-at-file 同款模式）。
import type {} from '@deepseek-ai/dsh-api-session-controller/client'
import type {} from '@deepseek-ai/dsh-api-workspace-controller/client'
import type {} from '@deepseek-ai/dsh-client-locale/client'
import { createSessionToolsApi } from './api.js'
import { createActions, selectArchivable } from './actions.js'
import { mountConfirmDialog } from './confirm-dialog.js'
import { NS, en, zh } from './locales.js'
import { createMenuInjector } from './menu-injector.js'
import { showToast } from './toast.js'

export const inject = ['slots', 'locale', 'sessions', 'workspaces']

/** 官方行菜单按钮 aria-label 双语形态（会话行 / 工作区行；名称用「…」与引号包裹）。 */
const SESSION_ARIA_PATTERNS: readonly RegExp[] = [
  /^会话“(.+)”的操作$/u,
  /^Session actions for (.+)$/,
]
const WORKSPACE_ARIA_PATTERNS: readonly RegExp[] = [
  /^工作区“(.+)”的操作$/u,
  /^Workspace actions for (.+)$/,
]

/**
 * ctx.sessions 的 duck-typed 最小面。真实运行面是 dsh-api-session-controller 的
 * ISessions（binding/list），但本包 host 侧 import '@deepseek-ai/dsh-session' 会把
 * 其旧 host 面 `Context.sessions: SessionStore` 合并进同一 tsc 程序——两个
 * declare module 同名属性在 skipLibCheck 下静默冲突且 SessionStore 胜出。
 * 与 dsh-desktop client（已归档，见 packages-archived/dsh-desktop/src/client/）同模式，
 * 绕开冲突、运行不受影响。
 */
interface ClientSessionsLike {
  readonly list: {
    getSnapshot(): {
      byId: Record<
        string,
        {
          id: string
          displayTitle: string
          running: boolean
          blank: boolean
          updatedAt: number
          origin?: 'subagent' | undefined
        }
      >
    }
  }
  binding(sessionId: string): { session: { rename(title: string): Promise<unknown> } } | undefined
}

function ariaNameOf(patterns: readonly RegExp[], value: string): string {
  for (const pattern of patterns) {
    const match = pattern.exec(value)
    if (match !== null) return match[1].trim()
  }
  return ''
}

export function apply(ctx: ClientContext): void {
  // 运行时自检标记（诊断用）：apply 正常进入即置位
  document.documentElement?.setAttribute('data-dst-loaded', '1')
  ctx.effect(() => ctx.locale.register(NS, { zh, en }), 'dsh-session-tools: dictionaries')
  // 本插件命名空间 t；官方 workspace 命名空间 wLocale（行菜单 aria/相对时间文本读取，
  // 官方字典缺席时 bind 返回键本身，由调用点兜底）。
  const sessions = ctx.sessions as unknown as ClientSessionsLike
  const t = ctx.locale.bind(NS) as (key: string, params?: Record<string, unknown>) => string
  const wLocale = ctx.locale.bind('workspace') as (
    key: string,
    params?: Record<string, unknown>,
  ) => string

  /** 官方 workspace 快照 → 注入/归档通用投影（readonly 数组就地展平）。 */
  function workspaceSnapshot() {
    const snapshot = ctx.workspaces.list.getSnapshot()
    return {
      items: snapshot.items.map((w) => ({
        workspaceId: w.workspaceId,
        title: w.title,
        sessionIds: [...w.sessionIds],
      })),
      archivedSessionIds: [...snapshot.archivedSessionIds],
    }
  }

  const api = createSessionToolsApi()
  const actions = createActions({
    api,
    binding: (sessionId: string) => {
      const bound = sessions.binding(sessionId)
      return bound === undefined ? undefined : { session: bound.session }
    },
    workspaces: {
      archiveSession: (sessionId: string) => ctx.workspaces.archiveSession(sessionId as SessionId),
      list: { getSnapshot: workspaceSnapshot },
    },
    sessions: { list: sessions.list },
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

  /** 工作区行「清空会话」：前置确认弹窗（统计 + 不可逆声明）→ 批量归档 → toast。 */
  const onClearWorkspace = (workspaceId: string): void => {
    const snapshot = ctx.workspaces.list.getSnapshot()
    const workspace = snapshot.items.find((w) => w.workspaceId === workspaceId)
    if (workspace === undefined) {
      showToast(document, t('error.unknown'), 'error')
      return
    }
    const selection = selectArchivable(
      { sessionIds: [...workspace.sessionIds] },
      sessions.list.getSnapshot(),
      snapshot.archivedSessionIds,
    )
    mountConfirmDialog(document, {
      title: t('clear.dialog.title', { name: workspace.title }),
      description: t('clear.dialog.description', { n: selection.targets.length }),
      confirmLabel: t('clear.dialog.confirm'),
      cancelLabel: t('clear.dialog.cancel'),
      danger: true,
      onConfirm: async () => {
        const result = await actions.clearWorkspace(workspaceId)
        showToast(
          document,
          result.archived > 0 ? t('clear.done', { n: result.archived }) : t('clear.none'),
          'info',
        )
      },
      onClose: () => {},
    })
  }

  ctx.effect(() => {
    if (typeof document === 'undefined') return () => {}
    const injector = createMenuInjector({
      root: document,
      localeHelpers: {
        isSessionAria: (value: string) => SESSION_ARIA_PATTERNS.some((p) => p.test(value)),
        isWorkspaceAria: (value: string) => WORKSPACE_ARIA_PATTERNS.some((p) => p.test(value)),
        sessionNameOf: (value: string) => ariaNameOf(SESSION_ARIA_PATTERNS, value),
        workspaceNameOf: (value: string) => ariaNameOf(WORKSPACE_ARIA_PATTERNS, value),
        /**
         * 官方相对时间文案（会话行多候选歧义消解用，分钟粒度近似）：
         * 优先官方 workspace 字典 time.minutes；字典不可得/键缺失时兜底返回
         * 分钟文本（官方文本不匹配即放弃注入，安全优先——见 progress ruling）。
         */
        timeLabel(updatedAt: number, now: number): string {
          const minutes = Math.max(0, Math.floor((now - updatedAt) / 60000))
          try {
            const text = wLocale('time.minutes', { n: minutes })
            if (typeof text === 'string' && text !== '' && text !== 'time.minutes') return text
          } catch {
            // bind 或字典不可得：走兜底
          }
          console.warn(
            '[dsh-session-tools] 官方 workspace 相对时间字典不可用，timeLabel 使用兜底分钟文本:',
            minutes,
          )
          return String(minutes) + 'min'
        },
      },
      sessions: { getSnapshot: () => sessions.list.getSnapshot() },
      workspaces: { getSnapshot: workspaceSnapshot },
      // getter 每次菜单注入即时取文案：locale 切换后新开的菜单跟随新语言
      labels: {
        get aiRename() {
          return t('menu.aiRename')
        },
        get clearWorkspace() {
          return t('menu.clearWorkspace')
        },
      },
      onAiRename,
      onClearWorkspace,
    })
    injector.start()
    // 运行时自检标记（诊断用）：注入器已启动
    document.documentElement?.setAttribute('data-dst-injector', '1')
    return () => injector.dispose()
  }, 'dsh-session-tools: menu injector')
}
