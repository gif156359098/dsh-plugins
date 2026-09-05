import type { SessionToolsApi } from './api.js'

export interface ArchivableSelection {
  readonly targets: string[]
  readonly running: string[]
}

/**
 * 清空范围过滤（纯函数导出便于测试）：
 * - running 会话 → running 列表（调用方应先禁用按钮，此处仍防御）；
 * - blank（无内容新会话）/ origin=subagent / 已归档 → 跳过。
 */
export function selectArchivable(
  workspace: { sessionIds: string[] },
  sessions: { byId: Record<string, { running?: boolean; blank?: boolean; origin?: string }> },
  archivedSessionIds: readonly string[],
): ArchivableSelection {
  const archived = new Set(archivedSessionIds)
  const targets: string[] = []
  const running: string[] = []
  for (const id of workspace.sessionIds) {
    const s = sessions.byId[id]
    if (s === undefined) continue
    if (s.running === true) {
      running.push(id)
      continue
    }
    if (s.blank === true || s.origin === 'subagent' || archived.has(id)) continue
    targets.push(id)
  }
  return { targets, running }
}

export interface ActionsDeps {
  readonly api: SessionToolsApi
  /** 官方 client 会话 binding（懒创建；未列出返回 undefined）。 */
  binding(sessionId: string): { session: { rename(title: string): Promise<unknown> } } | undefined
  readonly workspaces: {
    archiveSession(sessionId: string): Promise<void>
    list: {
      getSnapshot(): {
        items: { workspaceId: string; sessionIds: string[] }[]
        archivedSessionIds: string[]
      }
    }
  }
  readonly sessions: {
    list: {
      getSnapshot(): {
        byId: Record<string, { running?: boolean; blank?: boolean; origin?: string }>
      }
    }
  }
}

export interface ClearWorkspaceResult {
  readonly archived: number
  readonly skipped: string[]
}

export function createActions(deps: ActionsDeps) {
  return {
    /** AI 重命名：host 生成 → 官方 session.rename 落库（live/resume/投影全由官方承担）。 */
    async aiRename(sessionId: string): Promise<void> {
      const bound = deps.binding(sessionId)
      if (bound === undefined) {
        throw new Error('unknown session "' + sessionId + '"')
      }
      const title = await deps.api.aiRename(sessionId)
      const result = (await bound.session.rename(title)) as {
        ok?: boolean
        error?: { message?: string }
      }
      if (result.ok !== true) {
        throw new Error(result.error?.message ?? '标题落库失败')
      }
    },

    /** 清空会话：批量归档（跳过运行中/blank/subagent/已归档），失败单条记录并继续。 */
    async clearWorkspace(workspaceId: string): Promise<ClearWorkspaceResult> {
      const snapshot = deps.workspaces.list.getSnapshot()
      const workspace = snapshot.items.find((w) => w.workspaceId === workspaceId)
      if (workspace === undefined) throw new Error('unknown workspace "' + workspaceId + '"')
      const { targets, running } = selectArchivable(
        workspace,
        deps.sessions.list.getSnapshot(),
        snapshot.archivedSessionIds,
      )
      const skipped: string[] = [...running]
      let archived = 0
      for (const id of targets) {
        try {
          await deps.workspaces.archiveSession(id)
          archived++
        } catch (error) {
          skipped.push(id)
          console.warn('[dsh-session-tools] 归档会话失败 ' + id + ': ' + String(error))
        }
      }
      return { archived, skipped }
    },
  }
}
