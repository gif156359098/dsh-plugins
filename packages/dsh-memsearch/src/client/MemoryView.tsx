import type { MemsearchApi } from './api.js'
import { MemoryBrowser } from './MemoryBrowser.js'

/** 会话页「记忆」tab：铺满可用高度（官方 viewArea flex 子项）浏览当前工作区记忆文件。 */
export function MemoryView({
  api,
  sessionId,
  t,
}: {
  api: MemsearchApi
  sessionId: string
  t: (key: string, params?: Record<string, string>) => string
}) {
  return <MemoryBrowser api={api} sessionId={sessionId} t={t} fill />
}
