import { useEffect, useMemo, useRef } from 'react'
import { useNavigation, useSource, type NavigationStore, type SidebarScope } from './store.js'
import styles from './sidebar-filter.module.css'

interface RawSession {
  readonly id?: string
  readonly running?: boolean
  readonly updatedAt?: number
  readonly blank?: boolean
  readonly archived?: boolean
  readonly origin?: 'subagent'
}

interface SessionListLike {
  readonly ids: readonly string[]
  readonly byId: Readonly<Record<string, RawSession>>
}

interface WorkspaceViewLike {
  readonly workspaceId: string
  readonly sessionIds: readonly string[]
}

interface WorkspaceSnapshotLike {
  readonly archivedSessionIds: readonly string[]
  readonly items?: readonly WorkspaceViewLike[]
}

export interface SidebarFilterInjected {
  readonly store: NavigationStore
  readonly sessions: { getSnapshot(): SessionListLike; subscribe(listener: () => void): () => void }
  readonly workspaces: {
    getSnapshot(): WorkspaceSnapshotLike
    subscribe(listener: () => void): () => void
  }
  readonly t: (key: string) => string
}

function startOfToday(): number {
  const now = new Date()
  return new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime()
}

export function SidebarFilter({ injected }: { injected: SidebarFilterInjected }) {
  const { store, sessions, workspaces, t } = injected
  const snap = useNavigation(store)
  const list = useSource(sessions)
  const workspaceSnapshot = useSource(workspaces)
  const counts = useMemo(() => {
    const today = startOfToday()
    const archived = new Set(workspaceSnapshot.archivedSessionIds)
    let total = 0
    let running = 0
    let todayCount = 0
    for (const id of list.ids) {
      const row = list.byId[id]
      if (
        row === undefined ||
        row.blank === true ||
        row.archived === true ||
        archived.has(id) ||
        row.origin === 'subagent'
      )
        continue
      total += 1
      if (row.running === true) running += 1
      if ((row.updatedAt ?? 0) >= today) todayCount += 1
    }
    return { total, running, today: todayCount }
  }, [list, workspaceSnapshot.archivedSessionIds])

  const options: Array<{ scope: SidebarScope; label: string; count: number }> = [
    { scope: 'all', label: t('sidebar.all'), count: counts.total },
    { scope: 'running', label: t('sidebar.running'), count: counts.running },
    { scope: 'today', label: t('sidebar.today'), count: counts.today },
  ]

  const autoExpanded = useRef(new Set<string>())
  const userCollapsed = useRef(new Set<string>())
  const clicking = useRef<string | null>(null)
  const lastScope = useRef<SidebarScope>(snap.sidebarScope)

  // 工作区折叠时，官方不会渲染组内会话行，单靠行级 display:none 的筛选看不到命中会话。
  // 筛选激活时临时展开有命中的折叠工作区；切回「全部」或命中消失时还原。
  useEffect(() => {
    if (lastScope.current !== snap.sidebarScope) {
      lastScope.current = snap.sidebarScope
      userCollapsed.current.clear()
    }
    const area = document.querySelector<HTMLElement>('[data-sidebar-list-area]')
    if (area === null) return
    const workspaceRow = (id: string): HTMLElement | null =>
      area.querySelector<HTMLElement>(`[data-row-key="workspace:${id}"]`)
    const clickWorkspace = (row: HTMLElement, id: string): void => {
      clicking.current = id
      row.click()
      clicking.current = null
    }
    const onClick = (event: MouseEvent): void => {
      const target = event.target
      if (!(target instanceof Element) || clicking.current !== null) return
      const row = target.closest<HTMLElement>('[data-row-key^="workspace:"]')
      const id = row?.dataset.rowKey?.slice('workspace:'.length)
      if (row === null || id === undefined) return
      if (row.getAttribute('aria-expanded') === 'true') {
        // 用户主动收起我们临时展开的工作区：本筛选周期内不再自动展开它。
        if (autoExpanded.current.delete(id)) userCollapsed.current.add(id)
      } else {
        userCollapsed.current.delete(id)
      }
    }
    document.addEventListener('click', onClick, true)

    const today = startOfToday()
    const archived = new Set(workspaceSnapshot.archivedSessionIds)
    const wanted = new Set<string>()
    if (snap.sidebarScope !== 'all') {
      for (const workspace of workspaceSnapshot.items ?? []) {
        const hasMatch = workspace.sessionIds.some((id) => {
          const row = list.byId[id]
          if (row === undefined || row.blank === true || row.archived === true) return false
          if (row.origin === 'subagent' || archived.has(id)) return false
          return snap.sidebarScope === 'running'
            ? row.running === true
            : (row.updatedAt ?? 0) >= today
        })
        if (!hasMatch) continue
        const row = workspaceRow(workspace.workspaceId)
        if (row === null) continue
        const expanded = row.getAttribute('aria-expanded')
        if (expanded === 'false') {
          if (userCollapsed.current.has(workspace.workspaceId)) continue
          clickWorkspace(row, workspace.workspaceId)
          autoExpanded.current.add(workspace.workspaceId)
          wanted.add(workspace.workspaceId)
        } else if (expanded === 'true' && autoExpanded.current.has(workspace.workspaceId)) {
          wanted.add(workspace.workspaceId)
        }
      }
    }
    for (const id of Array.from(autoExpanded.current)) {
      if (wanted.has(id)) continue
      const row = workspaceRow(id)
      if (row?.getAttribute('aria-expanded') === 'true') clickWorkspace(row, id)
      autoExpanded.current.delete(id)
    }
    return () => document.removeEventListener('click', onClick, true)
  }, [list, snap.sidebarScope, workspaceSnapshot])

  return (
    <div className={styles.bar} data-session-navigation="sidebar-filter">
      {options.map((option) => (
        <button
          key={option.scope}
          type="button"
          className={`${styles.chip} ${snap.sidebarScope === option.scope ? styles.chipActive : ''}`}
          data-sidebar-scope={option.scope}
          aria-pressed={snap.sidebarScope === option.scope}
          onClick={() => store.setSidebarScope(option.scope)}
        >
          {option.label}
          <span className={styles.count}>{option.count}</span>
        </button>
      ))}
    </div>
  )
}
