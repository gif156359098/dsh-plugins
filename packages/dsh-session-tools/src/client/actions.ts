import type { SessionToolsApi } from './api.js'

export interface ActionsDeps {
  readonly api: SessionToolsApi
  /** 官方 client 会话 binding（懒创建；未列出返回 undefined）。 */
  binding(sessionId: string): { session: { rename(title: string): Promise<unknown> } } | undefined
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
  }
}
