import type { NavigationStore } from './store.js'
import { layoutSidebarTree } from './sidebar-tree.js'
import type { LineageLink } from '../lineage-contract.js'

interface SessionMeta {
  readonly running?: boolean
  readonly updatedAt?: number
  readonly parentId?: string
  readonly origin?: 'subagent' | 'side'
  readonly blank?: boolean
}

interface SessionSource {
  getSnapshot(): { readonly byId: Readonly<Record<string, SessionMeta>> }
  subscribe?(listener: () => void): () => void
}

const TREE_CLASSES = [
  'dsn-has-tree',
  'dsn-tree-link',
  'dsn-tree-root-branch',
  'dsn-tree-child-branch',
  'dsn-tree-child-last',
  'dsn-tree-child-mid',
] as const
const GROUP_CLASS = 'dsn-tree-group'
const WRAPPER_CLASS = 'dsn-tree-row-wrapper'
const DRAGGING_CLASS = 'dsn-tree-dragging'
const GROUP_FILTERED_CLASS = 'dsn-group-filtered'
const OVERFLOW_FILTERED_CLASS = 'dsn-overflow-filtered'

function startOfToday(): number {
  const now = new Date()
  return new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime()
}

function clearTreeRow(row: HTMLElement): void {
  for (const className of TREE_CLASSES) row.classList.remove(className)
  delete row.dataset.dsnTree
  row.style.removeProperty('--dsn-tree-x')
  row.style.removeProperty('--dsn-tree-arm')
}

function clearTreeContainer(container: HTMLElement): void {
  container.classList.remove(GROUP_CLASS)
  for (const wrapper of Array.from(container.children)) {
    if (!(wrapper instanceof HTMLElement) || !wrapper.classList.contains(WRAPPER_CLASS)) continue
    wrapper.classList.remove(WRAPPER_CLASS)
    wrapper.style.removeProperty('order')
  }
}

/** 在官方会话行上叠一条标签色条；只写 DOM，不改官方 React 状态。 */
export function installRowDecorator(store: NavigationStore, sessions?: SessionSource): () => void {
  let frame = 0
  const paintTree = (
    metaById: Readonly<Record<string, SessionMeta>>,
    lineage: Readonly<Record<string, LineageLink>>,
  ): void => {
    const area = document.querySelector<HTMLElement>('[data-sidebar-list-area]')
    if (area === null) return
    const rows = Array.from(area.querySelectorAll<HTMLElement>('[data-row-key^="session:"]'))
    // 先清掉上一帧的布局，避免行被移除/筛选后留下孤立的 order 与树线。
    for (const row of rows) clearTreeRow(row)
    for (const container of Array.from(area.querySelectorAll<HTMLElement>(`.${GROUP_CLASS}`))) {
      clearTreeContainer(container)
    }

    const groups = new Map<
      HTMLElement,
      Array<{ row: HTMLElement; wrapper: HTMLElement; id: string }>
    >()
    for (const row of rows) {
      const wrapper = row.parentElement
      const container = wrapper?.parentElement
      if (wrapper === null || container === null || container === undefined) continue
      const key = row.dataset.rowKey ?? ''
      const id = key.slice('session:'.length)
      const entries = groups.get(container) ?? []
      entries.push({ row, wrapper, id })
      groups.set(container, entries)
    }

    for (const [container, entries] of groups) {
      const visible = entries.filter((entry) => !entry.row.classList.contains('dsn-row-filtered'))
      if (visible.length === 0) continue
      const layout = layoutSidebarTree(
        visible.map((entry) => {
          const parentId = metaById[entry.id]?.parentId ?? lineage[entry.id]?.parentId
          return {
            id: entry.id,
            ...(parentId === undefined ? {} : { parentId }),
          }
        }),
      )
      const hasBranch = [...layout.links.values()].some(
        (link) => link.hasParent || link.hasChildren,
      )
      if (!hasBranch) continue
      container.classList.add(GROUP_CLASS)

      const visualIndex = new Map(layout.order.map((id, index) => [id, index]))
      for (const entry of entries) {
        entry.wrapper.classList.add(WRAPPER_CLASS)
        const order = visualIndex.get(entry.id)
        if (order === undefined) entry.wrapper.style.removeProperty('order')
        else entry.wrapper.style.order = String(order)
      }

      for (const entry of visible) {
        const link = layout.links.get(entry.id)
        if (link === undefined || (!link.hasParent && !link.hasChildren)) continue
        const { row } = entry
        const slot = row.firstElementChild instanceof HTMLElement ? row.firstElementChild : null
        const title = row.children[1] instanceof HTMLElement ? row.children[1] : null
        // 官方行的 loading 槽位在行首；线画在槽位中线，臂长接到标题起点。
        const slotLeft = slot?.offsetLeft ?? 0
        const slotWidth = slot?.offsetWidth ?? 0
        const titleLeft = title?.offsetLeft ?? 0
        const x = slotLeft > 0 && slotWidth > 0 ? slotLeft + slotWidth / 2 : 20
        const arm = titleLeft > x ? titleLeft - x : 14
        row.style.setProperty('--dsn-tree-x', `${Math.max(8, x)}px`)
        row.style.setProperty('--dsn-tree-arm', `${Math.max(6, arm)}px`)
        row.classList.add('dsn-has-tree', 'dsn-tree-link')
        if (!link.hasParent) {
          row.classList.add('dsn-tree-root-branch')
          row.dataset.dsnTree = 'root'
        } else if (link.hasChildren) {
          row.classList.add('dsn-tree-child-branch')
          row.dataset.dsnTree = 'child-branch'
        } else if (link.isLast) {
          row.classList.add('dsn-tree-child-last')
          row.dataset.dsnTree = 'child-last'
        } else {
          row.classList.add('dsn-tree-child-mid')
          row.dataset.dsnTree = 'child-mid'
        }
      }
    }
  }

  const paint = (): void => {
    frame = 0
    const snapshot = store.getSnapshot()
    const defs = new Map(snapshot.defs.map((tag) => [tag.id, tag]))
    const today = startOfToday()
    const metaById = sessions?.getSnapshot().byId ?? {}
    const rows = document.querySelectorAll<HTMLElement>('[data-row-key^="session:"]')
    for (const row of Array.from(rows)) {
      const key = row.dataset.rowKey ?? ''
      const id = key.slice('session:'.length)
      const assignment = snapshot.state.tags[id]
      const def = assignment === undefined ? undefined : defs.get(assignment.tagId)
      const meta = metaById[id]
      const hidden =
        snapshot.sidebarScope === 'running'
          ? meta?.running !== true
          : snapshot.sidebarScope === 'today'
            ? (meta?.updatedAt ?? 0) < today
            : false
      row.classList.toggle('dsn-row-filtered', hidden)
      if (def === undefined) {
        row.classList.remove('dsn-has-tag')
        row.style.removeProperty('--dsn-tag')
        delete row.dataset.dsnTag
        continue
      }
      row.classList.add('dsn-has-tag')
      row.style.setProperty('--dsn-tag', def.color)
      row.dataset.dsnTag = def.id
    }

    // 筛选时把没有命中会话的工作区分组一起收起；官方 DOM 不动，切回「全部」即恢复。
    for (const section of Array.from(
      document.querySelectorAll<HTMLElement>(`[data-sidebar-list-area] .${GROUP_FILTERED_CLASS}`),
    )) {
      section.classList.remove(GROUP_FILTERED_CLASS)
    }
    const groupSections = new Set<HTMLElement>()
    for (const row of Array.from(rows)) {
      const section = row.parentElement?.parentElement
      if (section instanceof HTMLElement) groupSections.add(section)
    }
    for (const workspace of Array.from(
      document.querySelectorAll<HTMLElement>('[data-row-key^="workspace:"]'),
    )) {
      const section = workspace.parentElement?.parentElement
      if (section instanceof HTMLElement) groupSections.add(section)
    }
    for (const section of groupSections) {
      const hasWorkspace = section.querySelector('[data-row-key^="workspace:"]') !== null
      const hasVisibleSession =
        section.querySelector('[data-row-key^="session:"]:not(.dsn-row-filtered)') !== null
      section.classList.toggle(
        GROUP_FILTERED_CLASS,
        snapshot.sidebarScope !== 'all' && hasWorkspace && !hasVisibleSession,
      )
    }
    // 筛选后组内还有命中会话时，官方「展开其余 N 个会话」仍按全量计数；
    // 展开只会露出被筛掉的行，所以在有隐藏行的分组里一起隐藏，切回「全部」即恢复。
    const area = document.querySelector<HTMLElement>('[data-sidebar-list-area]')
    if (area !== null) {
      for (const overflow of Array.from(
        area.querySelectorAll<HTMLElement>('[data-row-key^="overflow:"]'),
      )) {
        let group = overflow.parentElement
        while (
          group !== null &&
          group !== area &&
          group.querySelector('[data-row-key^="session:"]') === null
        ) {
          group = group.parentElement
        }
        const hasFiltered =
          group !== null &&
          group.querySelector('[data-row-key^="session:"].dsn-row-filtered') !== null
        overflow.classList.toggle(OVERFLOW_FILTERED_CLASS, hasFiltered)
      }
    }
    paintTree(metaById, store.getSnapshot().lineage)
  }
  const schedule = (): void => {
    if (frame !== 0) return
    frame = requestAnimationFrame(paint)
  }
  const stopStore = store.subscribe(schedule)
  const stopSessions = sessions?.subscribe?.(schedule)
  const observer = new MutationObserver(schedule)
  observer.observe(document.body, { subtree: true, childList: true })
  const onDragStart = (event: Event): void => {
    const target = event.target
    if (!(target instanceof Element)) return
    if (target.closest('[data-row-key^="session:"]') === null) return
    document.documentElement.classList.add(DRAGGING_CLASS)
  }
  const onDragEnd = (): void => document.documentElement.classList.remove(DRAGGING_CLASS)
  document.addEventListener('dragstart', onDragStart, true)
  document.addEventListener('dragend', onDragEnd, true)
  schedule()
  return () => {
    stopStore()
    stopSessions?.()
    observer.disconnect()
    document.removeEventListener('dragstart', onDragStart, true)
    document.removeEventListener('dragend', onDragEnd, true)
    document.documentElement.classList.remove(DRAGGING_CLASS)
    if (frame !== 0) cancelAnimationFrame(frame)
    for (const row of Array.from(document.querySelectorAll<HTMLElement>('.dsn-has-tag'))) {
      row.classList.remove('dsn-has-tag')
      row.style.removeProperty('--dsn-tag')
      delete row.dataset.dsnTag
    }
    for (const row of Array.from(document.querySelectorAll<HTMLElement>('.dsn-row-filtered'))) {
      row.classList.remove('dsn-row-filtered')
    }
    for (const section of Array.from(
      document.querySelectorAll<HTMLElement>(`.${GROUP_FILTERED_CLASS}`),
    )) {
      section.classList.remove(GROUP_FILTERED_CLASS)
    }
    for (const overflow of Array.from(
      document.querySelectorAll<HTMLElement>(`.${OVERFLOW_FILTERED_CLASS}`),
    )) {
      overflow.classList.remove(OVERFLOW_FILTERED_CLASS)
    }
    for (const row of Array.from(
      document.querySelectorAll<HTMLElement>('[data-row-key^="session:"]'),
    )) {
      clearTreeRow(row)
    }
    for (const container of Array.from(document.querySelectorAll<HTMLElement>(`.${GROUP_CLASS}`))) {
      clearTreeContainer(container)
    }
  }
}
