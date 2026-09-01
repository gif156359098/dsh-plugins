import type { MemsearchApi } from './api.js'
import { MemoryBrowser } from './MemoryBrowser.js'
import styles from './memory-view.module.css'

/**
 * 会话页「记忆」tab：铺满可用高度（官方 viewArea flex 子项）浏览当前工作区记忆文件。
 * 根上声明官方 composer 浮层视图契约 data-conversation-composer-overlay（同官方轨迹
 * 视图），官方据此隐藏聊天宽度拖拽句柄并把 composer 座位转为底部浮层（本视图自己的
 * 滚动容器在 memory-browser.module.css 中预留其高度 + 16px，见该文件 overlay 规则）。
 */
export function MemoryView({
  api,
  sessionId,
  t,
}: {
  api: MemsearchApi
  sessionId: string
  t: (key: string, params?: Record<string, string>) => string
}) {
  return (
    <div className={styles.view} data-conversation-composer-overlay="">
      <MemoryBrowser api={api} sessionId={sessionId} t={t} fill />
    </div>
  )
}
