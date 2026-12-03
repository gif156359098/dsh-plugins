import type { ConfigForm } from '@deepseek-ai/dsh-client-ui-settings/client'
import type { NavigationConfig } from './ConfigCard.js'

/**
 * 行尾「…」菜单的显示开关。
 *
 * 只改 html 上的 data 属性，由 rows.css 隐藏官方按钮；右键菜单、置顶和归档动作
 * 不受影响，配置关闭后仍可通过右键打开会话操作。
 */
export function installRowMenuVisibility(config: ConfigForm<NavigationConfig>): () => void {
  const root = document.documentElement
  const apply = (): void => {
    const snap = config.getSnapshot()
    const show = snap.status !== 'ready' || snap.value?.showRowMenu !== false
    if (show) delete root.dataset.dsnHideRowMenu
    else root.dataset.dsnHideRowMenu = 'true'
  }

  apply()
  const stop = config.subscribe(apply)
  return () => {
    stop()
    delete root.dataset.dsnHideRowMenu
  }
}
