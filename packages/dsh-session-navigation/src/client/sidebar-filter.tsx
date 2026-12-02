import { createRoot, type Root } from 'react-dom/client'
import { SidebarFilter } from './SidebarFilter.js'
import type { NavigationStore } from './store.js'

interface SessionListLike {
  readonly ids: readonly string[]
  readonly byId: Readonly<
    Record<
      string,
      {
        readonly running?: boolean
        readonly updatedAt?: number
        readonly blank?: boolean
        readonly archived?: boolean
        readonly origin?: 'subagent'
      }
    >
  >
}

interface SessionSource {
  getSnapshot(): SessionListLike
  subscribe(listener: () => void): () => void
}

interface WorkspaceSource {
  getSnapshot(): { readonly archivedSessionIds: readonly string[] }
  subscribe(listener: () => void): () => void
}

/** 侧栏列表顶部的工作集筛选；官方没有对应 slot，只能作为受控 DOM 装饰层挂载。 */
export function installSidebarFilter(
  store: NavigationStore,
  sessions: SessionSource,
  workspaces: WorkspaceSource,
  t: (key: string) => string,
): () => void {
  let host: HTMLDivElement | null = null
  let root: Root | null = null
  let area: HTMLElement | null = null

  const unmount = (): void => {
    root?.unmount()
    root = null
    host?.remove()
    host = null
    area = null
  }

  const mount = (): void => {
    const next = document.querySelector<HTMLElement>('[data-sidebar-list-area]')
    if (next === null) {
      if (host !== null) unmount()
      return
    }
    if (area === next && host !== null && next.contains(host)) return
    unmount()
    area = next
    host = document.createElement('div')
    host.dataset.sessionNavigation = 'sidebar-filter-host'
    next.insertBefore(host, next.firstChild)
    root = createRoot(host)
    root.render(<SidebarFilter injected={{ store, sessions, workspaces, t }} />)
  }

  const observer = new MutationObserver(mount)
  observer.observe(document.body, { childList: true, subtree: true })
  mount()
  return () => {
    observer.disconnect()
    unmount()
  }
}
