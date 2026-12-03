import {
  useEffect,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
  type KeyboardEvent,
  type ReactNode,
} from 'react'
import { useNavigation, useSource, type NavigationStore } from './store.js'
import {
  branchPath,
  buildFamilies,
  buildRows,
  formatRelative,
  tagMapOf,
  type SessionRow,
  type WorkspaceLike,
} from './model.js'
import { TagChip } from './TagChip.js'
import styles from './palette.module.css'

interface RawSession {
  readonly id: string
  readonly title?: string
  readonly displayTitle: string
  readonly parentId?: string
  readonly cwd?: string
  readonly origin?: 'subagent'
  readonly running: boolean
  readonly blank: boolean
  readonly updatedAt: number
}

interface SessionListLike {
  readonly ids: readonly string[]
  readonly byId: Readonly<Record<string, RawSession>>
}

interface WorkspaceSnapshotLike {
  readonly items: readonly WorkspaceLike[]
  readonly archivedSessionIds: readonly string[]
}

export interface PaletteInjected {
  readonly store: NavigationStore
  readonly sessions: { getSnapshot(): SessionListLike; subscribe(listener: () => void): () => void }
  readonly workspaces: {
    getSnapshot(): WorkspaceSnapshotLike
    subscribe(listener: () => void): () => void
  }
  readonly t: (key: string) => string
  readonly openSession: (sessionId: string) => void
  readonly openMap: () => void
  readonly createSession: () => void
}

type Item =
  | {
      readonly kind: 'command'
      readonly key: string
      readonly title: string
      readonly sub: string
      readonly run: () => void
    }
  | {
      readonly kind: 'session'
      readonly key: string
      readonly row: SessionRow
      readonly run: () => void
    }

type PaletteScope = 'all' | 'today' | 'running' | 'branches'

/** 「按族分组」的持久化键：跨会话记住偏好，默认关（保持按时间找会话的既有心智）。 */
const GROUP_KEY = 'dsh.session-navigation.palette.group'

function IconSearch() {
  return (
    <svg width="15" height="15" viewBox="0 0 16 16" fill="none" aria-hidden="true">
      <circle cx="7" cy="7" r="4.2" stroke="currentColor" strokeWidth="1.2" />
      <path d="m10.3 10.3 3 3" stroke="currentColor" strokeWidth="1.2" strokeLinecap="round" />
    </svg>
  )
}

function IconMap() {
  return (
    <svg width="12" height="12" viewBox="0 0 16 16" fill="none" aria-hidden="true">
      <rect x="2" y="2" width="5" height="5" rx="1.1" stroke="currentColor" strokeWidth="1.1" />
      <rect x="9" y="9" width="5" height="5" rx="1.1" stroke="currentColor" strokeWidth="1.1" />
      <path
        d="M7 4.5h2.5A1.5 1.5 0 0 1 11 6v3"
        stroke="currentColor"
        strokeWidth="1.1"
        strokeLinecap="round"
      />
      <path
        d="M4.5 7v3A1.5 1.5 0 0 0 6 11.5h3"
        stroke="currentColor"
        strokeWidth="1.1"
        strokeLinecap="round"
      />
    </svg>
  )
}

function IconPlus() {
  return (
    <svg width="12" height="12" viewBox="0 0 16 16" fill="none" aria-hidden="true">
      <path d="M8 3v10M3 8h10" stroke="currentColor" strokeWidth="1.2" strokeLinecap="round" />
    </svg>
  )
}

function IconChat() {
  return (
    <svg width="12" height="12" viewBox="0 0 16 16" fill="none" aria-hidden="true">
      <path
        d="M3 3.5h10v7.2H8.2L5.5 13v-2.3H3V3.5Z"
        stroke="currentColor"
        strokeWidth="1.1"
        strokeLinejoin="round"
      />
    </svg>
  )
}

function IconBranch() {
  return (
    <svg width="12" height="12" viewBox="0 0 16 16" fill="none" aria-hidden="true">
      <circle cx="4.5" cy="3.5" r="1.6" stroke="currentColor" strokeWidth="1.1" />
      <circle cx="4.5" cy="12.5" r="1.6" stroke="currentColor" strokeWidth="1.1" />
      <circle cx="11.5" cy="6.5" r="1.6" stroke="currentColor" strokeWidth="1.1" />
      <path
        d="M4.5 5.1v5.8M4.5 8.2h3.2a2.2 2.2 0 0 0 2.2-2.2v-.8"
        stroke="currentColor"
        strokeWidth="1.1"
        strokeLinecap="round"
      />
    </svg>
  )
}

function Highlight({ text, query }: { readonly text: string; readonly query: string }) {
  const needle = query.trim()
  if (needle === '') return <>{text}</>
  const index = text.toLowerCase().indexOf(needle.toLowerCase())
  if (index < 0) return <>{text}</>
  return (
    <>
      {text.slice(0, index)}
      <mark className={styles.highlight}>{text.slice(index, index + needle.length)}</mark>
      {text.slice(index + needle.length)}
    </>
  )
}

export function Palette({ injected }: { injected: PaletteInjected }) {
  const { store, t, openSession, openMap, createSession } = injected
  const snap = useNavigation(store)
  const list = useSource(injected.sessions)
  const workspaceSnapshot = useSource(injected.workspaces)
  const inputRef = useRef<HTMLInputElement>(null)
  const dialogRef = useRef<HTMLDivElement>(null)
  const restoreFocus = useRef<HTMLElement | null>(null)
  const [scope, setScope] = useState<PaletteScope>('all')
  const [workspaceScope, setWorkspaceScope] = useState<string | null>(null)
  const [groupByFamily, setGroupByFamily] = useState<boolean>(() => {
    try {
      return window.localStorage.getItem(GROUP_KEY) === '1'
    } catch {
      return false
    }
  })
  const open = snap.paletteOpen

  useEffect(() => {
    if (!open) return
    restoreFocus.current =
      document.activeElement instanceof HTMLElement ? document.activeElement : null
    const focus = (): void => {
      inputRef.current?.focus()
      inputRef.current?.select()
    }
    // 官方快捷键系统可能在 keyup 后把焦点还给 composer：连续补三次，越过这一拍。
    focus()
    const frame = requestAnimationFrame(focus)
    const timer = window.setTimeout(focus, 120)
    const late = window.setTimeout(focus, 420)
    return () => {
      cancelAnimationFrame(frame)
      window.clearTimeout(timer)
      window.clearTimeout(late)
      restoreFocus.current?.focus()
    }
  }, [open])

  const rows = useMemo(
    () =>
      buildRows(
        list.ids.map((id) => list.byId[id]).filter((row): row is RawSession => row !== undefined),
        workspaceSnapshot.items,
        workspaceSnapshot.archivedSessionIds,
        snap.state,
        snap.defs,
        { untitled: t('map.untitled'), noWorkspace: t('map.noWorkspace') },
        snap.lineage,
      ),
    [list, workspaceSnapshot, snap.state, snap.defs, t, snap.lineage],
  )

  const defs = useMemo(() => tagMapOf(snap.defs), [snap.defs])
  const todayStart = useMemo(() => {
    const now = new Date()
    return new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime()
  }, [])
  const branchIds = useMemo(() => {
    const ids = new Set<string>()
    for (const row of rows) {
      if (row.parentId !== undefined) {
        ids.add(row.id)
        ids.add(row.parentId)
      }
    }
    return ids
  }, [rows])
  const scopedRows = useMemo(
    () =>
      rows
        .filter((row) => workspaceScope === null || row.workspaceId === workspaceScope)
        .filter((row) => {
          if (scope === 'today') return (row.updatedAt ?? 0) >= todayStart
          if (scope === 'running') return row.running
          if (scope === 'branches') return branchIds.has(row.id)
          return true
        }),
    [rows, workspaceScope, scope, todayStart, branchIds],
  )
  // 「分支」Tab 恒定分组；其他 Tab 由顶部开关决定。分组是树线的前提：只有父子相邻才画得出线。
  const grouped = scope === 'branches' || groupByFamily
  const query = snap.paletteQuery.trim().replace(/^>\s*/, '')
  const q = query.toLowerCase()
  // 搜索必须先于分组：否则命中的子行仍带着已被过滤掉的父级缩进，树线会悬空。
  const searchedRows = useMemo(() => {
    if (q === '') return scopedRows
    return scopedRows.filter((row) => {
      const tag = row.tag === undefined ? '' : (defs.get(row.tag.tagId)?.label ?? '')
      return `${row.title} ${row.workspaceTitle} ${row.cwd ?? ''} ${tag}`.toLowerCase().includes(q)
    })
  }, [scopedRows, q, defs])
  const displayedRows = useMemo(
    () => (grouped ? buildFamilies(searchedRows).flatMap((family) => family.all) : searchedRows),
    [searchedRows, grouped],
  )
  const displayedIds = useMemo(() => new Set(displayedRows.map((row) => row.id)), [displayedRows])
  const titleById = useMemo(() => new Map(rows.map((row) => [row.id, row.title])), [rows])
  const treeInfo = useMemo(() => {
    type Info = { depth: number; hasChildren: boolean; isLast: boolean }
    if (!grouped) return new Map<string, Info>()
    const byId = new Map(displayedRows.map((row) => [row.id, row]))
    const childCounts = new Map<string, number>()
    for (const row of displayedRows) {
      if (row.parentId === undefined || !byId.has(row.parentId)) continue
      childCounts.set(row.parentId, (childCounts.get(row.parentId) ?? 0) + 1)
    }
    const pathOf = (row: SessionRow): SessionRow[] => {
      const path = [row]
      let current = row
      const seen = new Set<string>([row.id])
      while (current.parentId !== undefined) {
        const parent = byId.get(current.parentId)
        if (parent === undefined || seen.has(parent.id)) break
        seen.add(parent.id)
        path.unshift(parent)
        current = parent
      }
      return path
    }
    const paths = new Map(displayedRows.map((row) => [row.id, pathOf(row)]))
    const info = new Map<string, Info>()
    displayedRows.forEach((row, index) => {
      const path = paths.get(row.id) ?? [row]
      const depth = path.length - 1
      let isLast = true
      for (let next = index + 1; next < displayedRows.length; next += 1) {
        const other = displayedRows[next]
        const otherPath = paths.get(other.id) ?? [other]
        const otherDepth = otherPath.length - 1
        if (otherDepth < depth) break
        if (otherDepth === depth && otherPath[depth - 1]?.id === path[depth - 1]?.id) {
          isLast = false
          break
        }
      }
      info.set(row.id, {
        depth,
        hasChildren: (childCounts.get(row.id) ?? 0) > 0,
        isLast,
      })
    })
    return info
  }, [displayedRows, grouped])
  const commandItems: Item[] = []
  const commands: Array<{
    key: string
    title: string
    sub: string
    run: () => void
    icon: ReactNode
  }> = [
    {
      key: 'map',
      title: t('palette.openMap'),
      sub: t('map.subtitle'),
      run: openMap,
      icon: <IconMap />,
    },
    {
      key: 'new',
      title: t('palette.newSession'),
      sub: t('palette.hintOpenMap'),
      run: createSession,
      icon: <IconPlus />,
    },
  ]
  for (const view of snap.state.views) {
    commands.push({
      key: `view:${view.id}`,
      title: view.name,
      sub: `${t('views.apply')} · ${t('palette.hintOpenMap')}`,
      run: () => {
        store.setFilter(view.filters)
        openMap()
      },
      icon: <IconMap />,
    })
  }
  for (const command of commands) {
    if (q !== '' && !`${command.title} ${command.sub}`.toLowerCase().includes(q)) continue
    commandItems.push({
      kind: 'command',
      key: command.key,
      title: command.title,
      sub: command.sub,
      run: command.run,
    })
  }
  const sessionItems: Item[] = displayedRows
    .slice(0, 14)
    .map((row) => ({ kind: 'session', key: row.id, row, run: () => openSession(row.id) }))
  // 会话在前、命令在后：面板一打开就选中第一条会话，右侧预览直接有内容（设计稿 C 的主用例）。
  const items = [...sessionItems, ...commandItems]
  const selectedIndex = items.length === 0 ? -1 : Math.min(snap.paletteIndex, items.length - 1)
  const selected = selectedIndex === -1 ? undefined : items[selectedIndex]
  const selectedSession = selected?.kind === 'session' ? selected.row : undefined
  const selectedCommand =
    selected?.kind === 'command'
      ? commands.find((command) => command.key === selected.key)
      : undefined
  const path = selectedSession === undefined ? [] : branchPath(rows, selectedSession.id)
  const selectedDef =
    selectedSession?.tag === undefined ? undefined : defs.get(selectedSession.tag.tagId)
  const workspaceOptions = workspaceSnapshot.items
    .filter((workspace) => rows.some((row) => row.workspaceId === workspace.workspaceId))
    .slice(0, 6)

  useEffect(() => {
    if (!open) return
    store.setPaletteIndex(0)
  }, [open, scope, workspaceScope, grouped, store])
  useEffect(() => {
    try {
      window.localStorage.setItem(GROUP_KEY, groupByFamily ? '1' : '0')
    } catch {
      // 隐私模式写不进去时只是不记忆，不影响本次会话。
    }
  }, [groupByFamily])

  useEffect(() => {
    if (!open || selectedIndex < 0) return
    const element = document.querySelector<HTMLElement>(`[data-palette-index="${selectedIndex}"]`)
    element?.scrollIntoView({ block: 'nearest' })
  }, [open, selectedIndex])

  const run = (item: Item): void => {
    store.closePalette()
    item.run()
  }
  const down = (event: KeyboardEvent<HTMLDivElement>): void => {
    if (event.key === 'Escape') {
      event.preventDefault()
      store.closePalette()
      return
    }
    if (event.key === 'ArrowDown') {
      event.preventDefault()
      store.setPaletteIndex(Math.min(selectedIndex + 1, items.length - 1))
      return
    }
    if (event.key === 'ArrowUp') {
      event.preventDefault()
      store.setPaletteIndex(Math.max(selectedIndex - 1, 0))
      return
    }
    if (event.key === 'Enter' && selected !== undefined) {
      event.preventDefault()
      run(selected)
    }
  }

  // 面板打开后焦点可能被 composer 抢回（官方快捷键系统的 keyup 恢复），
  // 因此键盘操作挂到 document 捕获阶段：焦点在哪都能 ↑↓/Enter/Esc，且不会被编辑器吞掉。
  useEffect(() => {
    if (!open) return
    const onKeyDown = (event: globalThis.KeyboardEvent): void => {
      if (event.isComposing || event.keyCode === 229) return
      if (event.key === 'Tab') {
        const dialog = dialogRef.current
        if (dialog === null) return
        const focusable = [
          ...Array.from(
            dialog.querySelectorAll<HTMLElement>(
              'button:not([disabled]), input:not([disabled]), [tabindex="-1"]',
            ),
          ),
        ].filter((element) => element.getClientRects().length > 0)
        if (focusable.length === 0) {
          event.preventDefault()
          return
        }
        const first = focusable[0]
        const last = focusable[focusable.length - 1]
        const active = document.activeElement
        if (event.shiftKey && (active === first || !dialog.contains(active))) {
          event.preventDefault()
          last.focus()
        } else if (!event.shiftKey && active === last) {
          event.preventDefault()
          first.focus()
        }
        return
      }
      if (
        event.key === 'Escape' ||
        event.key === 'ArrowDown' ||
        event.key === 'ArrowUp' ||
        event.key === 'Enter'
      ) {
        event.preventDefault()
        event.stopPropagation()
        down(event as unknown as KeyboardEvent<HTMLDivElement>)
      }
    }
    document.addEventListener('keydown', onKeyDown, true)
    return () => document.removeEventListener('keydown', onKeyDown, true)
  })

  if (!open) return null

  return (
    <div
      className={styles.overlay}
      data-plugin="dsh-session-navigation"
      data-view="palette"
      data-session-navigation="palette"
      data-palette-query={snap.paletteQuery}
      onMouseDown={(event) => {
        if (event.target === event.currentTarget) store.closePalette()
      }}
    >
      <div
        ref={dialogRef}
        className={styles.dialog}
        role="dialog"
        aria-modal="true"
        aria-label={t('palette.placeholder')}
      >
        <div className={styles.searchRow}>
          <span className={styles.searchIcon}>
            <IconSearch />
          </span>
          <input
            ref={inputRef}
            className={styles.searchInput}
            value={snap.paletteQuery}
            placeholder={t('palette.placeholder')}
            onChange={(event) => store.setPaletteQuery(event.target.value)}
            aria-label={t('palette.placeholder')}
          />
          <kbd className={styles.esc}>esc</kbd>
        </div>
        <div className={styles.scopeBar} data-palette-scopes="">
          <div className={styles.scopeRow}>
            <button
              type="button"
              className={`${styles.scopeChip} ${scope === 'all' ? styles.scopeChipActive : ''}`}
              data-palette-scope="all"
              onClick={() => setScope('all')}
            >
              {t('palette.quickAll')}
            </button>
            <button
              type="button"
              className={`${styles.scopeChip} ${scope === 'today' ? styles.scopeChipActive : ''}`}
              data-palette-scope="today"
              onClick={() => setScope(scope === 'today' ? 'all' : 'today')}
            >
              {t('palette.quickToday')}
            </button>
            <button
              type="button"
              className={`${styles.scopeChip} ${scope === 'running' ? styles.scopeChipActive : ''}`}
              data-palette-scope="running"
              onClick={() => setScope(scope === 'running' ? 'all' : 'running')}
            >
              {t('palette.quickRunning')}
            </button>
            <button
              type="button"
              className={`${styles.scopeChip} ${scope === 'branches' ? styles.scopeChipActive : ''}`}
              data-palette-scope="branches"
              onClick={() => setScope(scope === 'branches' ? 'all' : 'branches')}
            >
              {t('palette.quickBranch')}
            </button>
            <button
              type="button"
              className={`${styles.scopeChip} ${grouped ? styles.scopeChipActive : ''} ${scope === 'branches' ? styles.scopeChipLocked : ''}`}
              data-palette-group={grouped ? 'on' : 'off'}
              title={t('palette.groupHint')}
              aria-pressed={grouped}
              disabled={scope === 'branches'}
              onClick={() => setGroupByFamily((value) => !value)}
            >
              {t('palette.groupFamilies')}
            </button>
            <span className={styles.scopeDivider} />
            <span className={styles.scopeLabel}>{t('map.workspaces')}</span>
            <button
              type="button"
              className={`${styles.scopeChip} ${workspaceScope === null ? styles.scopeChipActive : ''}`}
              data-palette-workspace="all"
              onClick={() => setWorkspaceScope(null)}
            >
              {t('common.all')}
            </button>
            {workspaceOptions.map((workspace) => (
              <button
                key={workspace.workspaceId}
                type="button"
                className={`${styles.scopeChip} ${workspaceScope === workspace.workspaceId ? styles.scopeChipActive : ''}`}
                data-palette-workspace={workspace.workspaceId}
                title={workspace.title}
                onClick={() =>
                  setWorkspaceScope(
                    workspaceScope === workspace.workspaceId ? null : workspace.workspaceId,
                  )
                }
              >
                {workspace.title}
              </button>
            ))}
          </div>
        </div>
        <div className={styles.body}>
          <div className={styles.results}>
            {sessionItems.length > 0 && (
              <>
                <div className={styles.groupLabel}>
                  {t('palette.sessions')} <span>{sessionItems.length}</span>
                </div>
                {items
                  .filter(
                    (item): item is Extract<Item, { kind: 'session' }> => item.kind === 'session',
                  )
                  .map((item, offset) => {
                    const index = offset
                    const def =
                      item.row.tag === undefined ? undefined : defs.get(item.row.tag.tagId)
                    const tree = treeInfo.get(item.row.id)
                    const showTree = tree !== undefined && (tree.depth > 0 || tree.hasChildren)
                    const depth = tree?.depth ?? 0
                    // 分组时父子相邻、树线已经表达同源；只有父不在当前结果里（未分组或跨过滤）才用来源标记兜底。
                    const parentTitle =
                      item.row.parentId === undefined ||
                      (grouped && displayedIds.has(item.row.parentId))
                        ? undefined
                        : titleById.get(item.row.parentId)
                    const archived = item.row.archived ? ` · ${t('palette.archived')}` : ''
                    const sub =
                      parentTitle === undefined
                        ? `${item.row.workspaceTitle}${archived}`
                        : `${t('palette.branchOf')} ${parentTitle}${archived}`
                    return (
                      <button
                        key={item.key}
                        type="button"
                        data-palette-item="session"
                        data-palette-title={item.row.title}
                        data-palette-index={index}
                        data-palette-depth={tree?.depth ?? 0}
                        data-palette-branch-from={parentTitle}
                        className={`${styles.item} ${showTree ? styles.itemTree : ''} ${selectedIndex === index ? styles.itemSelected : ''}`}
                        style={
                          {
                            '--tree-depth': depth,
                          } as CSSProperties
                        }
                        onMouseEnter={() => store.setPaletteIndex(index)}
                        onClick={() => run(item)}
                      >
                        {showTree && tree !== undefined && (
                          <span
                            className={styles.treeRail}
                            data-palette-tree-line={tree.depth}
                            aria-hidden="true"
                          >
                            {tree.depth === 0 ? (
                              <>
                                <span className={styles.treeRootStem} data-palette-tree-root="" />
                                <span
                                  className={styles.treeRootArm}
                                  data-palette-tree-root-arm=""
                                />
                              </>
                            ) : (
                              <>
                                <span
                                  className={`${styles.treeTrunk} ${tree.isLast ? styles.treeTrunkEnd : ''}`}
                                  style={{ left: (tree.depth - 1) * 14 }}
                                  data-palette-tree-trunk={tree.depth - 1}
                                  data-palette-tree-trunk-end={tree.isLast ? '' : undefined}
                                />
                                <span
                                  className={styles.treeArm}
                                  style={{ left: (tree.depth - 1) * 14 }}
                                  data-palette-tree-arm=""
                                />
                              </>
                            )}
                            {tree.hasChildren && tree.depth > 0 && (
                              <span
                                className={styles.treeStem}
                                style={{ left: tree.depth * 14 }}
                                data-palette-tree-stem=""
                              />
                            )}
                          </span>
                        )}
                        <span
                          className={`${styles.itemIcon} ${parentTitle === undefined ? '' : styles.itemIconBranch}`}
                        >
                          {parentTitle === undefined ? <IconChat /> : <IconBranch />}
                        </span>
                        <span className={styles.itemMain}>
                          <span className={styles.itemTitle}>
                            <Highlight text={item.row.title} query={snap.paletteQuery} />
                          </span>
                          <span className={styles.itemSub} title={sub}>
                            {sub}
                          </span>
                        </span>
                        <span className={styles.itemSide}>
                          {def !== undefined && <TagChip def={def} />}
                          <span className={styles.itemTime}>
                            {formatRelative(item.row.updatedAt, t)}
                          </span>
                          {selectedIndex === index && <span className={styles.enterHint}>↵</span>}
                        </span>
                      </button>
                    )
                  })}
              </>
            )}
            {commandItems.length > 0 && (
              <>
                <div className={styles.groupLabel}>{t('palette.commands')}</div>
                {items
                  .filter(
                    (item): item is Extract<Item, { kind: 'command' }> => item.kind === 'command',
                  )
                  .map((item, offset) => {
                    const index = sessionItems.length + offset
                    return (
                      <button
                        key={item.key}
                        type="button"
                        data-palette-item="command"
                        data-palette-index={index}
                        className={`${styles.item} ${selectedIndex === index ? styles.itemSelected : ''}`}
                        onMouseEnter={() => store.setPaletteIndex(index)}
                        onClick={() => run(item)}
                      >
                        <span className={styles.itemIcon}>
                          {item.key === 'new' ? <IconPlus /> : <IconMap />}
                        </span>
                        <span className={styles.itemMain}>
                          <span className={styles.itemTitle}>{item.title}</span>
                          <span className={styles.itemSub}>{item.sub}</span>
                        </span>
                        {selectedIndex === index && <span className={styles.enterHint}>↵</span>}
                      </button>
                    )
                  })}
              </>
            )}
            {items.length === 0 && <div className={styles.empty}>{t('palette.empty')}</div>}
          </div>
          <aside className={styles.preview} data-palette-preview="">
            {selectedSession === undefined ? (
              selectedCommand === undefined ? (
                <div className={styles.previewHint}>{t('palette.noPreview')}</div>
              ) : (
                <>
                  <div className={styles.previewLabel}>{t('palette.commands')}</div>
                  <h3 className={styles.previewTitle}>{selectedCommand.title}</h3>
                  <div className={styles.previewMeta}>{selectedCommand.sub}</div>
                  <div className={styles.previewSection}>
                    <div className={styles.previewSectionHead}>{t('palette.hintOpenMap')}</div>
                    <div className={styles.previewReason}>↵ {t('palette.hintOpen')}</div>
                  </div>
                  <div className={styles.previewSection}>
                    <div className={styles.previewSectionHead}>{t('palette.shortcut')}</div>
                    <div className={styles.keyRow}>
                      <kbd>⌘</kbd>
                      <kbd>⇧</kbd>
                      <kbd>K</kbd>
                      <span>{t('palette.hintOpen')}</span>
                    </div>
                  </div>
                </>
              )
            ) : (
              <>
                <div className={styles.previewLabel}>{t('palette.preview')}</div>
                <h3 className={styles.previewTitle}>{selectedSession.title}</h3>
                <div className={styles.previewMeta}>
                  <span>{selectedSession.workspaceTitle}</span>
                  <span>·</span>
                  <span>{formatRelative(selectedSession.updatedAt, t)}</span>
                  {selectedSession.archived && (
                    <>
                      <span>·</span>
                      <span>{t('palette.archived')}</span>
                    </>
                  )}
                </div>
                {selectedSession.tag !== undefined && selectedDef !== undefined && (
                  <div className={styles.previewSection}>
                    <div className={styles.previewSectionHead}>
                      <span>{t('palette.tags')}</span>
                      <span>
                        {selectedSession.tag.source === 'manual'
                          ? t('palette.manual')
                          : t('palette.auto')}{' '}
                        {Math.round(selectedSession.tag.confidence * 100)}%
                      </span>
                    </div>
                    <div className={styles.previewTag}>
                      <TagChip
                        def={selectedDef}
                        confidence={selectedSession.tag.confidence}
                        source={selectedSession.tag.source}
                      />
                    </div>
                    {selectedSession.tag.reason !== undefined && (
                      <div className={styles.previewReason}>{selectedSession.tag.reason}</div>
                    )}
                  </div>
                )}
                <div className={styles.previewSection}>
                  <div className={styles.previewSectionHead}>{t('palette.branch')}</div>
                  <div className={styles.path}>
                    {path.map((row, index) => (
                      <div
                        key={row.id}
                        className={`${styles.pathRow} ${row.id === selectedSession.id ? styles.pathRowCurrent : ''}`}
                      >
                        <span className={styles.pathElbow}>{index === 0 ? '●' : '└'}</span>
                        <span className={styles.pathText}>{row.title}</span>
                      </div>
                    ))}
                  </div>
                </div>
                <div className={styles.previewSection}>
                  <div className={styles.previewSectionHead}>{t('palette.recent')}</div>
                  <div className={styles.previewMeta}>
                    {formatRelative(selectedSession.updatedAt, t)}
                  </div>
                  {selectedSession.cwd !== undefined && (
                    <div className={styles.previewReason} style={{ wordBreak: 'break-all' }}>
                      {selectedSession.cwd}
                    </div>
                  )}
                </div>
              </>
            )}
          </aside>
        </div>
        <div className={styles.footer}>
          <span>
            <kbd>↑</kbd>
            <kbd>↓</kbd> {t('palette.hintMove')}
          </span>
          <span>
            <kbd>↵</kbd> {t('palette.hintOpen')}
          </span>
          <span>
            <kbd>esc</kbd> {t('palette.hintClose')}
          </span>
          <span className={styles.footerRight}>
            <kbd>⌘</kbd>
            <kbd>⇧</kbd>
            <kbd>K</kbd>
          </span>
        </div>
      </div>
    </div>
  )
}
