import styles from './tab-bar.module.css'

export type TabId = 'overview' | 'sessions' | 'projects' | 'detail'

/** 顺序即 UI 顺序（测试与探针都按它断言）。 */
export const TAB_IDS: readonly TabId[] = ['overview', 'sessions', 'projects', 'detail']

export interface TabBarProps {
  active: TabId
  onChange: (id: TabId) => void
  t: (key: string) => string
}

/**
 * 页面内顶部 tab（P3 Task 2）。插件不能往宿主侧栏加路由，所以 TokenTracker 的
 * 左侧导航在这里换成全屏页内部的 tab 条。
 *
 * `data-usage-tab` 是**稳定 DOM 契约**（类名是 CSS Modules 哈希），探针按它定位；
 * 与既有的 `data-usage-dashboard` / `data-usage-head` 同款约定。
 */
export function TabBar({ active, onChange, t }: TabBarProps): JSX.Element {
  return (
    <nav className={styles.bar} role="tablist">
      {TAB_IDS.map((id) => (
        <button
          key={id}
          type="button"
          role="tab"
          data-usage-tab={id}
          aria-selected={id === active}
          className={styles.tab + (id === active ? ' ' + styles.active : '')}
          onClick={() => onChange(id)}
        >
          {t('usage-stats.tab.' + id)}
        </button>
      ))}
    </nav>
  )
}
