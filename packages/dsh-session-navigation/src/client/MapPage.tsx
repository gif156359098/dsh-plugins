import { useEffect, useMemo, useRef, useState, type CSSProperties, type RefObject } from 'react'
import { Tooltip } from '@deepseek-ai/dsh-client-ui-primitives/client'
import { useSource, useNavigation, type NavigationStore } from './store.js'
import {
  MAX_CUSTOM_TAGS,
  TAG_COLORS,
  TAG_LABEL_MAX,
  branchPath,
  buildFamilies,
  buildRows,
  boardColumns,
  filterFamilies,
  filterRows,
  formatRelative,
  statusOf,
  tagCounts,
  tagMapOf,
  timelineFamilyGroups,
  type SessionFamily,
  type SessionRow,
  type WorkspaceLike,
} from './model.js'
import { tagErrorText } from './tag-error.js'
import { TagChip } from './TagChip.js'
import { rowOf, type SessionRowLike, type SessionSource } from './session-source.js'
import styles from './map.module.css'

type QuickFilter = 'all' | 'today' | 'pending' | 'branches'

interface WorkspaceSnapshotLike {
  readonly items: readonly WorkspaceLike[]
  readonly archivedSessionIds: readonly string[]
}

export interface MapPageInjected {
  readonly store: NavigationStore
  readonly sessions: SessionSource
  readonly workspaces: {
    getSnapshot(): WorkspaceSnapshotLike
    subscribe(listener: () => void): () => void
  }
  readonly t: (key: string) => string
  readonly openSession: (sessionId: string) => void
  readonly close: () => void
  readonly createSession: () => void
}

/**
 * 会话地图一次要展示上千条记录。首屏只挂载可视区附近的一批卡片，
 * 滚动到列表末尾的哨兵再追加，避免打开面板时一次性创建上万个 DOM 节点。
 */
const PAGE_SIZE = 60
const PAGE_STEP = 60
const PAGE_MARGIN = '600px 0px'

function useProgressiveList(
  total: number,
  scrollRoot: RefObject<HTMLDivElement | null>,
): { visibleCount: number; sentinelRef: RefObject<HTMLDivElement | null> } {
  const [visibleCount, setVisibleCount] = useState(PAGE_SIZE)
  const sentinelRef = useRef<HTMLDivElement>(null)

  useEffect(() => {
    if (visibleCount >= total) return
    const sentinel = sentinelRef.current
    if (sentinel === null) return
    const observer = new IntersectionObserver(
      (entries) => {
        if (entries.some((entry) => entry.isIntersecting)) {
          setVisibleCount((count) => Math.min(count + PAGE_STEP, total))
        }
      },
      { root: scrollRoot.current, rootMargin: PAGE_MARGIN },
    )
    observer.observe(sentinel)
    return () => observer.disconnect()
  }, [visibleCount, total, scrollRoot])

  return { visibleCount, sentinelRef }
}

function IconSearch() {
  return (
    <svg width="13" height="13" viewBox="0 0 16 16" fill="none" aria-hidden="true">
      <circle cx="7" cy="7" r="4.2" stroke="currentColor" strokeWidth="1.2" />
      <path d="m10.3 10.3 3 3" stroke="currentColor" strokeWidth="1.2" strokeLinecap="round" />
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

function IconCalendar() {
  return (
    <svg width="12" height="12" viewBox="0 0 16 16" fill="none" aria-hidden="true">
      <rect
        x="2.5"
        y="3.5"
        width="11"
        height="10"
        rx="1.5"
        stroke="currentColor"
        strokeWidth="1.1"
      />
      <path
        d="M2.5 6.5h11M5.5 2v3M10.5 2v3"
        stroke="currentColor"
        strokeWidth="1.1"
        strokeLinecap="round"
      />
    </svg>
  )
}

function IconMap() {
  return (
    <svg width="14" height="14" viewBox="0 0 16 16" fill="none" aria-hidden="true">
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

function IconBranch() {
  return (
    <svg width="13" height="13" viewBox="0 0 16 16" fill="none" aria-hidden="true">
      <circle cx="4" cy="3" r="1.5" stroke="currentColor" strokeWidth="1.1" />
      <circle cx="12" cy="11" r="1.5" stroke="currentColor" strokeWidth="1.1" />
      <path
        d="M4 4.5v3A3.5 3.5 0 0 0 7.5 11H10"
        stroke="currentColor"
        strokeWidth="1.1"
        strokeLinecap="round"
      />
      <circle cx="4" cy="13" r="1.5" stroke="currentColor" strokeWidth="1.1" />
      <path d="M4 11V8.5" stroke="currentColor" strokeWidth="1.1" strokeLinecap="round" />
    </svg>
  )
}

function IconBoard() {
  return (
    <svg width="13" height="13" viewBox="0 0 16 16" fill="none" aria-hidden="true">
      <rect
        x="2.2"
        y="2.5"
        width="3.1"
        height="11"
        rx="0.9"
        stroke="currentColor"
        strokeWidth="1.1"
      />
      <rect
        x="6.5"
        y="2.5"
        width="3.1"
        height="7.5"
        rx="0.9"
        stroke="currentColor"
        strokeWidth="1.1"
      />
      <rect
        x="10.8"
        y="2.5"
        width="3.1"
        height="9.5"
        rx="0.9"
        stroke="currentColor"
        strokeWidth="1.1"
      />
    </svg>
  )
}

function IconTimeline() {
  return (
    <svg width="13" height="13" viewBox="0 0 16 16" fill="none" aria-hidden="true">
      <path
        d="M3 4h10M3 8h7M3 12h9"
        stroke="currentColor"
        strokeWidth="1.2"
        strokeLinecap="round"
      />
      <circle cx="1.6" cy="4" r="0.8" fill="currentColor" />
      <circle cx="1.6" cy="8" r="0.8" fill="currentColor" />
      <circle cx="1.6" cy="12" r="0.8" fill="currentColor" />
    </svg>
  )
}

function IconArrow() {
  return (
    <svg width="11" height="11" viewBox="0 0 16 16" fill="none" aria-hidden="true">
      <path
        d="M3.5 8h9M9 4.5 12.5 8 9 11.5"
        stroke="currentColor"
        strokeWidth="1.2"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  )
}

function IconClose() {
  return (
    <svg width="12" height="12" viewBox="0 0 16 16" fill="none" aria-hidden="true">
      <path d="m4 4 8 8M12 4l-8 8" stroke="currentColor" strokeWidth="1.2" strokeLinecap="round" />
    </svg>
  )
}

function IconArchive() {
  return (
    <svg width="12" height="12" viewBox="0 0 16 16" fill="none" aria-hidden="true">
      <path
        d="M2.5 5.2h11v7.3a1.2 1.2 0 0 1-1.2 1.2H3.7a1.2 1.2 0 0 1-1.2-1.2V5.2Z"
        stroke="currentColor"
        strokeWidth="1.1"
      />
      <path d="M2 2.4h12v2.8H2z" stroke="currentColor" strokeWidth="1.1" strokeLinejoin="round" />
      <path d="M6.2 8.2h3.6" stroke="currentColor" strokeWidth="1.1" strokeLinecap="round" />
    </svg>
  )
}

function IconSpark() {
  return (
    <svg width="12" height="12" viewBox="0 0 16 16" fill="none" aria-hidden="true">
      <path
        d="M8 2.4c.4 2.3 1.3 3.2 3.6 3.6-2.3.4-3.2 1.3-3.6 3.6C7.6 7.3 6.7 6.4 4.4 6c2.3-.4 3.2-1.3 3.6-3.6Z"
        stroke="currentColor"
        strokeWidth="1.05"
        strokeLinejoin="round"
      />
      <path
        d="M12 9.2c.2 1.2.7 1.7 1.9 1.9-1.2.2-1.7.7-1.9 1.9-.2-1.2-.7-1.7-1.9-1.9 1.2-.2 1.7-.7 1.9-1.9Z"
        stroke="currentColor"
        strokeWidth="1.05"
        strokeLinejoin="round"
      />
    </svg>
  )
}

function Dot({ running }: { running: boolean }) {
  return <span className={`${styles.branchDot} ${running ? styles.branchDotRunning : ''}`} />
}

function StatusPill({ row, t }: { row: SessionRow; t: (key: string) => string }) {
  const status = statusOf(row)
  const label =
    status.key === 'running'
      ? t('map.running')
      : status.key === 'archived'
        ? t('map.archivedState')
        : t('map.idle')
  return (
    <span
      className={`${styles.statusPill} ${status.key === 'running' ? styles.statusPillRunning : ''} ${status.key === 'archived' ? styles.statusPillArchived : ''}`}
    >
      <span className={styles.statusDot} />
      {label}
    </span>
  )
}

/** fork = 从父会话复制出来的会话；与「会话内子智能体」是两个概念。 */
function ForkBadge({ row, t }: { row: SessionRow; t: (key: string) => string }) {
  if (row.parentId === undefined) return null
  return (
    <Tooltip
      label={row.parentInferred === true ? t('map.forkInferredHint') : t('map.forkHint')}
      side="top"
      delayMs={300}
      maxWidth={280}
      portal
    >
      <span
        className={styles.forkTag}
        data-map-fork={row.parentInferred === true ? 'inferred' : 'official'}
      >
        {t('map.fork')}
      </span>
    </Tooltip>
  )
}

function SubagentBadge({ row, t }: { row: SessionRow; t: (key: string) => string }) {
  if (row.subagentCount === undefined || row.subagentCount === 0) return null
  return (
    <Tooltip label={t('map.subagentHint')} side="top" delayMs={300} maxWidth={280} portal>
      <span className={styles.subagentTag} data-map-subagents={row.subagentCount}>
        {row.subagentCount} {t('map.subagents')}
      </span>
    </Tooltip>
  )
}

function SessionLine({
  row,
  t,
  active,
  root,
  depth = 1,
  hasChildren = false,
  onSelect,
  onOpen,
  defs,
}: {
  row: SessionRow
  t: (key: string) => string
  active: boolean
  root?: boolean
  depth?: number
  hasChildren?: boolean
  onSelect: () => void
  onOpen: () => void
  defs: ReturnType<typeof tagMapOf>
}) {
  const def = row.tag === undefined ? undefined : defs.get(row.tag.tagId)
  return (
    <Tooltip label={t('map.open')} side="right" delayMs={300} portal>
      <div
        className={`${styles.branchRow} ${root ? styles.rootRow : ''} ${active ? styles.branchRowActive : ''}`}
        role="button"
        data-map-row={row.id}
        data-parent-inferred={row.parentInferred === true ? 'true' : undefined}
        data-fork-depth={depth}
        style={
          {
            '--fork-depth': depth,
            '--fork-indent': `${Math.max(0, depth - 1) * 14}px`,
          } as CSSProperties
        }
        tabIndex={0}
        onClick={onSelect}
        onDoubleClick={onOpen}
        onKeyDown={(event) => {
          if (event.key === 'Enter') onOpen()
          if (event.key === ' ') {
            event.preventDefault()
            onSelect()
          }
        }}
      >
        <Dot running={row.running} />
        <span className={styles.branchTitle} data-map-row-title="">
          {row.title}
        </span>
        <ForkBadge row={row} t={t} />
        <SubagentBadge row={row} t={t} />
        {def !== undefined && <TagChip def={def} className={styles.branchTag} />}
        <span className={styles.branchTime}>{formatRelative(row.updatedAt, t)}</span>
        {hasChildren && (
          <span
            className={styles.branchStem}
            style={{ left: depth * 14 }}
            data-map-branch-stem=""
            aria-hidden="true"
          />
        )}
      </div>
    </Tooltip>
  )
}

function FamilyCard({
  family,
  t,
  activeId,
  onSelect,
  onOpen,
  defs,
}: {
  family: SessionFamily
  t: (key: string) => string
  activeId: string | undefined
  onSelect: (id: string) => void
  onOpen: (id: string) => void
  defs: ReturnType<typeof tagMapOf>
}) {
  const [expanded, setExpanded] = useState(false)
  const rootTag = family.root.tag === undefined ? undefined : defs.get(family.root.tag.tagId)
  // family.all 含嵌套 fork；只去掉根自己，子智能体已在数据层排除。
  const forks = family.all.slice(1)
  const byId = new Map(family.all.map((row) => [row.id, row]))
  const parentIds = new Set(forks.map((row) => row.parentId))
  const depthOf = (row: SessionRow): number => {
    let depth = 0
    let current: SessionRow | undefined = row
    const seen = new Set<string>()
    while (current?.parentId !== undefined && !seen.has(current.id)) {
      seen.add(current.id)
      const parent = byId.get(current.parentId)
      if (parent === undefined) break
      depth += 1
      current = parent
    }
    return depth
  }
  const visible = expanded ? forks : forks.slice(0, 3)
  const hidden = forks.length - visible.length
  const confidence =
    family.root.tag === undefined ? 0 : Math.round(family.root.tag.confidence * 100)
  return (
    <div
      className={`${styles.family} ${forks.length > 0 ? styles.familyBranched : ''} ${activeId === family.root.id ? styles.familyActive : ''}`}
      data-family-id={family.root.id}
      data-family-title={family.root.title}
      data-family-children={forks.length}
    >
      <div
        className={styles.familyHead}
        role="button"
        tabIndex={0}
        onClick={() => onSelect(family.root.id)}
        onDoubleClick={() => onOpen(family.root.id)}
        onKeyDown={(event) => {
          if (event.key === 'Enter') onOpen(family.root.id)
        }}
      >
        <span
          className={styles.familyBar}
          style={{ '--tag-color': rootTag?.color } as CSSProperties}
        />
        <span className={styles.familyTitleWrap}>
          <span className={styles.familyTitle}>{family.root.title}</span>
          <span className={styles.familySub}>
            <span>{family.root.workspaceTitle}</span>
            <span>·</span>
            <span>{formatRelative(family.updatedAt, t)}</span>
            {family.runningCount > 0 && (
              <>
                <span>·</span>
                <span>
                  {family.runningCount} {t('map.running')}
                </span>
              </>
            )}
            {family.root.subagentCount !== undefined && family.root.subagentCount > 0 && (
              <>
                <span>·</span>
                <Tooltip
                  label={t('map.subagentHint')}
                  side="top"
                  delayMs={300}
                  maxWidth={280}
                  portal
                >
                  <span data-map-subagents={family.root.subagentCount}>
                    {family.root.subagentCount} {t('map.subagents')}
                  </span>
                </Tooltip>
              </>
            )}
          </span>
          {family.root.tag?.reason !== undefined && (
            <span className={styles.familyReason}>{family.root.tag.reason}</span>
          )}
        </span>
        {family.root.tag?.source === 'auto' && (
          <Tooltip label={t('map.confidence')} side="top" delayMs={300} maxWidth={280} portal>
            <span className={styles.familyAi}>{confidence}%</span>
          </Tooltip>
        )}
        {family.root.tag !== undefined && rootTag !== undefined && (
          <TagChip
            def={rootTag}
            confidence={family.root.tag.confidence}
            source={family.root.tag.source}
          />
        )}
        <ForkBadge row={family.root} t={t} />
        {forks.length > 0 && (
          <Tooltip label={t('map.forkCountHint')} side="top" delayMs={300} maxWidth={280} portal>
            <span className={styles.familyCount}>
              <IconBranch />
              {forks.length}
            </span>
          </Tooltip>
        )}
        <Tooltip label={t('map.open')} side="top" delayMs={300} portal>
          <button
            className={styles.iconButton}
            type="button"
            aria-label={t('map.open')}
            onClick={(event) => {
              event.stopPropagation()
              onOpen(family.root.id)
            }}
          >
            <IconArrow />
          </button>
        </Tooltip>
      </div>
      {forks.length > 0 && (
        <div className={styles.branchList}>
          {visible.map((child) => (
            <SessionLine
              key={child.id}
              row={child}
              t={t}
              active={activeId === child.id}
              depth={depthOf(child)}
              hasChildren={parentIds.has(child.id)}
              onSelect={() => onSelect(child.id)}
              onOpen={() => onOpen(child.id)}
              defs={defs}
            />
          ))}
          {hidden > 0 && (
            <button className={styles.branchMore} type="button" onClick={() => setExpanded(true)}>
              + {hidden} {t('map.branchCount')}
            </button>
          )}
        </div>
      )}
    </div>
  )
}

function ForestView({
  families,
  t,
  activeId,
  onSelect,
  onOpen,
  defs,
  scrollRoot,
}: {
  families: readonly SessionFamily[]
  t: (key: string) => string
  activeId: string | undefined
  onSelect: (id: string) => void
  onOpen: (id: string) => void
  defs: ReturnType<typeof tagMapOf>
  scrollRoot: RefObject<HTMLDivElement | null>
}) {
  const forest = useProgressiveList(families.length, scrollRoot)
  const visibleFamilies = families.slice(0, forest.visibleCount)
  return (
    <>
      <div className={styles.resultMeta}>
        <span>
          <strong data-map-families-total="">{families.length}</strong> {t('map.familyUnit')}
        </span>
        <span>{t('map.footer')}</span>
      </div>
      {visibleFamilies.map((family) => (
        <FamilyCard
          key={family.key}
          family={family}
          t={t}
          activeId={activeId}
          onSelect={onSelect}
          onOpen={onOpen}
          defs={defs}
        />
      ))}
      {forest.visibleCount < families.length && (
        <div
          ref={forest.sentinelRef}
          className={styles.listSentinel}
          data-map-sentinel=""
          aria-hidden="true"
        />
      )}
    </>
  )
}

function BoardView({
  rows,
  t,
  activeId,
  onSelect,
  onOpen,
  defs,
  scrollRoot,
}: {
  rows: readonly SessionRow[]
  t: (key: string) => string
  activeId: string | undefined
  onSelect: (id: string) => void
  onOpen: (id: string) => void
  defs: ReturnType<typeof tagMapOf>
  scrollRoot: RefObject<HTMLDivElement | null>
}) {
  const columns = boardColumns(rows).filter(
    (column) => column.key !== 'archived' || column.rows.length > 0,
  )
  const maxRows = columns.reduce((max, column) => Math.max(max, column.rows.length), 0)
  const board = useProgressiveList(maxRows, scrollRoot)
  return (
    <>
      <div className={styles.board} data-map-board="">
        {columns.map((column) => (
          <div className={styles.column} key={column.key} data-board-column={column.key}>
            <div className={styles.columnHead}>
              <span
                className={`${styles.columnDot} ${column.key === 'running' ? styles.columnDotRunning : ''}`}
              />
              {column.key === 'running'
                ? t('map.running')
                : column.key === 'archived'
                  ? t('map.archived')
                  : t('map.idle')}
              <span className={styles.columnCount}>{column.rows.length}</span>
            </div>
            {column.rows.length === 0 && (
              <div className={styles.columnEmpty}>{t('map.columnEmpty')}</div>
            )}
            {column.rows.slice(0, board.visibleCount).map((row) => {
              const def = row.tag === undefined ? undefined : defs.get(row.tag.tagId)
              return (
                <button
                  key={row.id}
                  type="button"
                  className={`${styles.boardCard} ${activeId === row.id ? styles.boardCardActive : ''}`}
                  onClick={() => onSelect(row.id)}
                  onDoubleClick={() => onOpen(row.id)}
                >
                  <span className={styles.boardTitle}>{row.title}</span>
                  <span className={styles.boardMeta}>
                    <ForkBadge row={row} t={t} />
                    <SubagentBadge row={row} t={t} />
                    {def !== undefined && <TagChip def={def} />}
                    <span>{row.workspaceTitle}</span>
                    <span>·</span>
                    <span>{formatRelative(row.updatedAt, t)}</span>
                  </span>
                </button>
              )
            })}
          </div>
        ))}
      </div>
      {board.visibleCount < maxRows && (
        <div
          ref={board.sentinelRef}
          className={styles.listSentinel}
          data-map-sentinel=""
          aria-hidden="true"
        />
      )}
    </>
  )
}

function TimelineView({
  families,
  t,
  activeId,
  onSelect,
  onOpen,
  defs,
  scrollRoot,
}: {
  families: readonly SessionFamily[]
  t: (key: string) => string
  activeId: string | undefined
  onSelect: (id: string) => void
  onOpen: (id: string) => void
  defs: ReturnType<typeof tagMapOf>
  scrollRoot: RefObject<HTMLDivElement | null>
}) {
  const timeline = useProgressiveList(families.length, scrollRoot)
  const groups = timelineFamilyGroups(families.slice(0, timeline.visibleCount))
  return (
    <>
      <div className={styles.timeline} data-map-timeline="">
        {groups.map((group) => (
          <div className={styles.timelineGroup} key={group.key}>
            <div className={styles.timelineLabel}>{t(`map.${group.key}`)}</div>
            {group.families.map((family) => {
              const root = family.root
              const def = root.tag === undefined ? undefined : defs.get(root.tag.tagId)
              const branchCount = family.all.length - 1
              return (
                <button
                  key={family.key}
                  type="button"
                  data-timeline-family={root.id}
                  className={`${styles.timelineRow} ${activeId === root.id ? styles.timelineRowActive : ''}`}
                  onClick={() => onSelect(root.id)}
                  onDoubleClick={() => onOpen(root.id)}
                >
                  <span className={styles.timelineTime}>
                    {new Date(family.updatedAt).toLocaleTimeString(undefined, {
                      hour: '2-digit',
                      minute: '2-digit',
                    })}
                  </span>
                  <span className={styles.timelineMain}>
                    <span className={styles.timelineTitle}>{root.title}</span>
                    <span className={styles.timelineSub}>
                      {root.workspaceTitle} · {family.all.length} {t('map.sessions')}
                    </span>
                  </span>
                  {branchCount > 0 && (
                    <Tooltip
                      label={t('map.forkCountHint')}
                      side="top"
                      delayMs={300}
                      maxWidth={280}
                      portal
                    >
                      <span className={styles.familyCount}>
                        <IconBranch />
                        {branchCount}
                      </span>
                    </Tooltip>
                  )}
                  <SubagentBadge row={root} t={t} />
                  {def !== undefined && <TagChip def={def} />}
                </button>
              )
            })}
          </div>
        ))}
      </div>
      {timeline.visibleCount < families.length && (
        <div
          ref={timeline.sentinelRef}
          className={styles.listSentinel}
          data-map-sentinel=""
          aria-hidden="true"
        />
      )}
    </>
  )
}

export function MapPage({ injected }: { injected: MapPageInjected }) {
  const { store, t, openSession, close } = injected
  const contentRef = useRef<HTMLDivElement>(null)
  const [inspectorDismissed, setInspectorDismissed] = useState(false)
  const [viewFormOpen, setViewFormOpen] = useState(false)
  const [viewName, setViewName] = useState('')
  const [viewSaving, setViewSaving] = useState(false)
  const [tagFormOpen, setTagFormOpen] = useState(false)
  const [tagName, setTagName] = useState('')
  const [tagColor, setTagColor] = useState<string>(TAG_COLORS[0])
  const [tagSaving, setTagSaving] = useState(false)
  const [tagError, setTagError] = useState<string | null>(null)
  const [quick, setQuick] = useState<QuickFilter>('all')
  const snap = useNavigation(store)
  const list = useSource(injected.sessions)
  const workspaceSnapshot = useSource(injected.workspaces)
  const sessions = list
  const rows = useMemo(
    () =>
      buildRows(
        sessions.ids
          .map((id) => rowOf(sessions.byId, id))
          .filter((row): row is SessionRowLike => row !== undefined),
        workspaceSnapshot.items,
        workspaceSnapshot.archivedSessionIds,
        snap.state,
        snap.defs,
        { untitled: t('map.untitled'), noWorkspace: t('map.noWorkspace') },
        snap.lineage,
      ),
    [sessions, workspaceSnapshot, snap.state, snap.defs, t, snap.lineage],
  )
  const currentSessions = useMemo(() => rows.filter((row) => !row.archived), [rows])
  const familyRows = useMemo(
    () => rows.filter((row) => snap.filters.showArchived || !row.archived),
    [rows, snap.filters.showArchived],
  )
  const baseFamilies = useMemo(
    () => filterFamilies(buildFamilies(familyRows), snap.filters, snap.defs),
    [familyRows, snap.filters, snap.defs],
  )
  const todayStart = useMemo(() => {
    const now = new Date()
    return new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime()
  }, [])
  const quickCounts = useMemo(() => {
    const familiesWithChildren = buildFamilies(currentSessions).filter(
      (family) => family.all.length > 1,
    )
    return {
      today: currentSessions.filter((row) => (row.updatedAt ?? 0) >= todayStart).length,
      pending: currentSessions.filter(
        (row) => row.tag?.source === 'auto' && row.tag.confidence < 0.8,
      ).length,
      branches: familiesWithChildren.length,
    }
  }, [currentSessions, todayStart])
  const families = useMemo(() => {
    if (quick === 'today') {
      return baseFamilies.filter((family) => family.updatedAt >= todayStart)
    }
    if (quick === 'pending') {
      return baseFamilies.filter((family) =>
        family.all.some((row) => row.tag?.source === 'auto' && row.tag.confidence < 0.8),
      )
    }
    if (quick === 'branches') return baseFamilies.filter((family) => family.all.length > 1)
    return baseFamilies
  }, [baseFamilies, quick, todayStart])
  const visibleRows = useMemo(
    () => families.flatMap((family) => family.all).sort((a, b) => b.updatedAt - a.updatedAt),
    [families],
  )
  const filterKey = [
    snap.filters.tagId ?? '',
    snap.filters.workspaceId ?? '',
    snap.filters.status,
    snap.filters.query,
    snap.filters.showArchived ? '1' : '0',
  ].join('|')
  const viewResetKey = `${quick}|${snap.mapView}|${filterKey}`
  useEffect(() => {
    contentRef.current?.scrollTo({ top: 0 })
  }, [viewResetKey])
  const tagFacets = useMemo(
    () => tagCounts(rows, snap.defs).filter((item) => item.count > 0),
    [rows, snap.defs],
  )
  const defs = useMemo(() => tagMapOf(snap.defs), [snap.defs])
  const activeId = snap.inspectorId ?? (inspectorDismissed ? undefined : visibleRows[0]?.id)
  const active = activeId === undefined ? undefined : rows.find((row) => row.id === activeId)
  const activePath = active === undefined ? [] : branchPath(rows, active.id)
  const activityEvents = useMemo(() => {
    if (active === undefined) return []
    const quote = (text: string): string => `${t('map.quoteOpen')}${text}${t('map.quoteClose')}`
    const events: { readonly key: string; readonly text: string; readonly at: number }[] = []
    if (active.tag !== undefined) {
      const label = defs.get(active.tag.tagId)?.label ?? active.tag.tagId
      events.push({
        key: 'tag',
        text: `${active.tag.source === 'manual' ? t('map.activityManualTag') : t('map.activityAutoTag')}${quote(label)}`,
        at: active.tag.updatedAt,
      })
    }
    for (const child of rows) {
      if (child.parentId !== active.id || child.archived) continue
      events.push({
        key: `fork:${child.id}`,
        text: `${t('map.activityBranch')}${quote(child.title)}`,
        at: child.updatedAt,
      })
    }
    return events.sort((a, b) => b.at - a.at).slice(0, 3)
  }, [active, defs, rows, t])
  const archiveCount = rows.filter((row) => row.archived).length
  const runningCount = currentSessions.filter((row) => row.running).length
  const idleCount = currentSessions.length - runningCount
  const taggedCount = currentSessions.filter((row) => row.tag !== undefined).length
  const coverage =
    currentSessions.length === 0 ? 0 : Math.round((taggedCount / currentSessions.length) * 100)

  useEffect(() => {
    setTagFormOpen(false)
    setTagName('')
    setTagError(null)
    setTagSaving(false)
  }, [activeId])

  const openTagForm = (): void => {
    setTagName('')
    setTagColor(TAG_COLORS[0])
    setTagError(null)
    setTagFormOpen(true)
  }

  const createTag = async (): Promise<void> => {
    if (active === undefined) return
    const label = tagName.trim()
    if (label === '') {
      setTagError(t('tag.invalid'))
      return
    }
    if (snap.state.customTags.length >= MAX_CUSTOM_TAGS) {
      setTagError(t('tag.limit'))
      return
    }
    setTagSaving(true)
    setTagError(null)
    try {
      const def = await store.createTag(label, tagColor)
      await store.setTag(active.id, def.id)
      setTagFormOpen(false)
      setTagName('')
      setTagColor(TAG_COLORS[0])
    } catch (caught) {
      setTagError(tagErrorText(caught, t))
    } finally {
      setTagSaving(false)
    }
  }

  useEffect(() => {
    if (snap.inspectorId !== null) {
      setInspectorDismissed(false)
      return
    }
    if (!inspectorDismissed && activeId !== undefined) store.selectInspector(activeId)
  }, [activeId, snap.inspectorId, inspectorDismissed, store])

  const select = (id: string): void => {
    setInspectorDismissed(false)
    store.selectInspector(id)
  }
  const open = (id: string): void => {
    openSession(id)
  }
  const clearFilters = (): void => {
    setQuick('all')
    store.setFilter({ tagId: null, workspaceId: null, status: 'all', query: '' })
  }
  const selectedTagDef = active?.tag === undefined ? undefined : defs.get(active.tag.tagId)
  const heading =
    quick === 'today'
      ? t('map.today')
      : quick === 'pending'
        ? t('map.pending')
        : quick === 'branches'
          ? t('map.branches')
          : t('map.allSessions')

  const submitView = async (): Promise<void> => {
    if (viewName.trim() === '' || viewSaving) return
    setViewSaving(true)
    const ok = await store.saveView(viewName)
    setViewSaving(false)
    if (ok) {
      setViewName('')
      setViewFormOpen(false)
    }
  }

  return (
    <div
      className={`${styles.page} ${inspectorDismissed ? styles.pageNoInspector : ''}`}
      data-plugin="dsh-session-navigation"
      data-view="map"
      data-session-navigation="map"
      data-map-page=""
    >
      <aside className={styles.rail}>
        <div className={styles.brand}>
          <span className={styles.brandMark}>
            <IconMap />
          </span>
          <span>
            <div className={styles.brandTitle}>{t('map.title')}</div>
            <div className={styles.brandSub}>session navigation</div>
          </span>
          <Tooltip label={t('map.back')} side="top" delayMs={300} portal>
            <button
              className={styles.iconButton}
              type="button"
              data-map-close=""
              aria-label={t('map.back')}
              style={{ marginLeft: 'auto' }}
              onClick={close}
            >
              <IconClose />
            </button>
          </Tooltip>
        </div>
        <div className={styles.railScroll}>
          <div className={styles.section} style={{ marginTop: 0 }}>
            <div className={styles.sectionHead}>
              <span>{t('map.workSet')}</span>
            </div>
            <button
              type="button"
              data-map-quick="today"
              className={`${styles.navItem} ${quick === 'today' ? styles.navItemActive : ''}`}
              onClick={() => setQuick(quick === 'today' ? 'all' : 'today')}
            >
              <span className={styles.navIcon}>
                <IconCalendar />
              </span>
              <span className={styles.navLabel}>{t('map.today')}</span>
              <span className={styles.navCount}>{quickCounts.today}</span>
            </button>
            <button
              type="button"
              data-map-quick="pending"
              className={`${styles.navItem} ${quick === 'pending' ? styles.navItemActive : ''}`}
              onClick={() => setQuick(quick === 'pending' ? 'all' : 'pending')}
            >
              <span className={styles.navIcon}>
                <IconSpark />
              </span>
              <span className={styles.navLabel}>{t('map.pending')}</span>
              <span className={styles.navCount}>{quickCounts.pending}</span>
            </button>
            <button
              type="button"
              data-map-quick="branches"
              className={`${styles.navItem} ${quick === 'branches' ? styles.navItemActive : ''}`}
              onClick={() => setQuick(quick === 'branches' ? 'all' : 'branches')}
            >
              <span className={styles.navIcon}>
                <IconBranch />
              </span>
              <span className={styles.navLabel}>{t('map.branches')}</span>
              <span className={styles.navCount} data-map-count="branches">
                {quickCounts.branches}
              </span>
            </button>
          </div>
          <div className={styles.section}>
            <div className={styles.sectionHead}>
              <span>{t('views.title')}</span>
              <span>{snap.state.views.length}</span>
            </div>
            {snap.state.views.map((view) => (
              <div className={styles.viewRow} key={view.id}>
                <Tooltip label={t('views.apply')} side="top" delayMs={300} portal>
                  <button
                    type="button"
                    className={styles.viewApply}
                    data-map-view-saved={view.id}
                    onClick={() => {
                      setQuick('all')
                      store.setFilter(view.filters)
                    }}
                  >
                    <span className={styles.viewDot} />
                    <span className={styles.viewName}>{view.name}</span>
                    <span className={styles.facetCount}>
                      {filterRows(rows, view.filters, snap.defs).length}
                    </span>
                  </button>
                </Tooltip>
                <Tooltip label={t('views.delete')} side="top" delayMs={300} portal>
                  <button
                    type="button"
                    className={styles.viewDelete}
                    aria-label={t('views.delete')}
                    onClick={() => void store.deleteView(view.id)}
                  >
                    <IconClose />
                  </button>
                </Tooltip>
              </div>
            ))}
            {viewFormOpen ? (
              <form
                className={styles.viewForm}
                data-view-form=""
                onKeyDown={(event) => {
                  if (event.key !== 'Escape' || event.nativeEvent.isComposing) return
                  event.preventDefault()
                  // 表单获得焦点时才消费 Esc；命令面板等更上层的捕获处理器仍先拿到事件。
                  event.stopPropagation()
                  if (viewSaving) return
                  setViewName('')
                  setViewFormOpen(false)
                }}
                onSubmit={(event) => {
                  event.preventDefault()
                  void submitView()
                }}
              >
                <input
                  className={styles.viewInput}
                  data-view-name=""
                  value={viewName}
                  maxLength={40}
                  autoFocus
                  aria-label={t('views.namePlaceholder')}
                  placeholder={t('views.namePlaceholder')}
                  onChange={(event) => setViewName(event.target.value)}
                />
                <Tooltip label={t('views.cancelHint')} side="top" delayMs={300} portal>
                  <button
                    className={styles.viewCancel}
                    type="button"
                    data-view-cancel=""
                    disabled={viewSaving}
                    onClick={() => {
                      setViewName('')
                      setViewFormOpen(false)
                    }}
                  >
                    {t('views.cancel')}
                  </button>
                </Tooltip>
                <button
                  className={styles.viewSave}
                  type="submit"
                  data-view-save=""
                  disabled={viewSaving || viewName.trim() === ''}
                >
                  {t('views.saveConfirm')}
                </button>
              </form>
            ) : (
              <button
                type="button"
                className={styles.viewAdd}
                data-view-add=""
                onClick={() => setViewFormOpen(true)}
              >
                + {t('views.save')}
              </button>
            )}
          </div>
          <button
            type="button"
            data-map-nav="all"
            className={`${styles.navItem} ${quick === 'all' && snap.filters.tagId === null && snap.filters.workspaceId === null && snap.filters.status === 'all' ? styles.navItemActive : ''}`}
            onClick={clearFilters}
          >
            <span className={styles.navIcon}>
              <IconMap />
            </span>
            <span className={styles.navLabel}>{t('map.allSessions')}</span>
            <span className={styles.navCount}>{currentSessions.length}</span>
          </button>
          <button
            type="button"
            data-map-nav="running"
            className={`${styles.navItem} ${snap.filters.status === 'running' ? styles.navItemActive : ''}`}
            onClick={() => {
              setQuick('all')
              store.setFilter({ status: snap.filters.status === 'running' ? 'all' : 'running' })
            }}
          >
            <span className={styles.navIcon}>
              <span
                className={styles.columnDotRunning}
                style={{
                  width: 6,
                  height: 6,
                  borderRadius: '50%',
                  background: 'var(--dsw-alias-state-success-primary)',
                }}
              />
            </span>
            <span className={styles.navLabel}>{t('map.running')}</span>
            <span className={styles.navCount}>{runningCount}</span>
          </button>
          <button
            type="button"
            data-map-nav="idle"
            className={`${styles.navItem} ${snap.filters.status === 'idle' ? styles.navItemActive : ''}`}
            onClick={() => {
              setQuick('all')
              store.setFilter({ status: snap.filters.status === 'idle' ? 'all' : 'idle' })
            }}
          >
            <span className={styles.navIcon}>
              <span
                style={{
                  width: 6,
                  height: 6,
                  borderRadius: '50%',
                  background: 'var(--dsw-alias-label-tertiary)',
                }}
              />
            </span>
            <span className={styles.navLabel}>{t('map.idle')}</span>
            <span className={styles.navCount}>{idleCount}</span>
          </button>
          <div className={styles.section}>
            <div className={styles.sectionHead}>
              <span>{t('map.tags')}</span>
              {snap.filters.tagId !== null && (
                <button
                  className={styles.sectionReset}
                  type="button"
                  onClick={() => store.setFilter({ tagId: null })}
                >
                  {t('map.reset')}
                </button>
              )}
            </div>
            {tagFacets.map(({ def, count }) => (
              <button
                key={def.id}
                type="button"
                className={`${styles.facetItem} ${snap.filters.tagId === def.id ? styles.facetItemActive : ''}`}
                onClick={() =>
                  store.setFilter({ tagId: snap.filters.tagId === def.id ? null : def.id })
                }
              >
                <span
                  className={styles.tagDot}
                  style={{ '--tag-color': def.color } as CSSProperties}
                />
                <span className={styles.facetText}>{def.label}</span>
                <span className={styles.facetCount}>{count}</span>
              </button>
            ))}
          </div>
          <div className={styles.section}>
            <div className={styles.sectionHead}>
              <span>{t('map.workspaces')}</span>
              {snap.filters.workspaceId !== null && (
                <button
                  className={styles.sectionReset}
                  type="button"
                  onClick={() => store.setFilter({ workspaceId: null })}
                >
                  {t('map.reset')}
                </button>
              )}
            </div>
            {workspaceSnapshot.items.slice(0, 7).map((workspace) => {
              const count = currentSessions.filter(
                (row) => row.workspaceId === workspace.workspaceId,
              ).length
              if (count === 0) return null
              return (
                <button
                  key={workspace.workspaceId}
                  type="button"
                  className={`${styles.facetItem} ${snap.filters.workspaceId === workspace.workspaceId ? styles.facetItemActive : ''}`}
                  onClick={() =>
                    store.setFilter({
                      workspaceId:
                        snap.filters.workspaceId === workspace.workspaceId
                          ? null
                          : workspace.workspaceId,
                    })
                  }
                >
                  <span
                    className={styles.tagRing}
                    style={{ '--tag-color': 'var(--dsw-alias-label-tertiary)' } as CSSProperties}
                  />
                  <span className={styles.facetText}>{workspace.title}</span>
                  <span className={styles.facetCount}>{count}</span>
                </button>
              )
            })}
          </div>
          {archiveCount > 0 && (
            <button
              type="button"
              className={styles.archivedToggle}
              data-map-archived-toggle=""
              onClick={() => store.setFilter({ showArchived: !snap.filters.showArchived })}
            >
              <IconArchive />
              {snap.filters.showArchived ? t('map.hideArchived') : t('map.showArchived')}
              <span className={styles.navCount} style={{ marginLeft: 'auto' }}>
                {archiveCount}
              </span>
            </button>
          )}
        </div>
        <div className={styles.railFoot}>{t('map.legend')}</div>
      </aside>

      <section className={styles.center}>
        <div className={styles.topbar}>
          <div className={styles.heading}>
            <div className={styles.title}>
              {heading}
              <span className={styles.count}>
                {visibleRows.length} {t('map.sessions')}
              </span>
            </div>
            <div className={styles.subtitle}>{t('map.subtitle')}</div>
          </div>
          <label className={styles.search}>
            <IconSearch />
            <input
              data-map-search=""
              value={snap.filters.query}
              placeholder={t('map.search')}
              onChange={(event) => store.setFilter({ query: event.target.value })}
              aria-label={t('map.search')}
            />
          </label>
          <div className={styles.segmented}>
            <button
              type="button"
              data-map-view="forest"
              className={`${styles.segment} ${snap.mapView === 'forest' ? styles.segmentActive : ''}`}
              onClick={() => store.setMapView('forest')}
            >
              <IconBranch />
              {t('map.forest')}
            </button>
            <button
              type="button"
              data-map-view="board"
              className={`${styles.segment} ${snap.mapView === 'board' ? styles.segmentActive : ''}`}
              onClick={() => store.setMapView('board')}
            >
              <IconBoard />
              {t('map.board')}
            </button>
            <button
              type="button"
              data-map-view="timeline"
              className={`${styles.segment} ${snap.mapView === 'timeline' ? styles.segmentActive : ''}`}
              onClick={() => store.setMapView('timeline')}
            >
              <IconTimeline />
              {t('map.timeline')}
            </button>
          </div>
          <button
            type="button"
            className={styles.newViewButton}
            data-map-new-view=""
            onClick={() => setViewFormOpen(true)}
          >
            <IconPlus /> {t('views.new')}
          </button>
          <Tooltip label={t('common.close')} side="top" delayMs={300} portal>
            <button
              type="button"
              className={styles.topbarClose}
              data-map-close-top=""
              aria-label={t('common.close')}
              onClick={close}
            >
              <IconClose />
            </button>
          </Tooltip>
        </div>
        <div className={styles.coverage} data-map-ai="">
          <span className={styles.coverageIcon}>
            <IconSpark />
          </span>
          <div className={styles.coverageMain}>
            <div className={styles.coverageLine}>
              <span>{t('map.aiCoverage')}</span>
              <strong>
                {taggedCount}/{currentSessions.length}
              </strong>
              <span className={styles.coveragePercent}>{coverage}%</span>
            </div>
            <span className={styles.coverageTrack}>
              <span className={styles.coverageFill} style={{ width: `${coverage}%` }} />
            </span>
          </div>
          <button
            type="button"
            className={styles.coverageAction}
            disabled={quickCounts.pending === 0}
            onClick={() => setQuick(quick === 'pending' ? 'all' : 'pending')}
          >
            {quickCounts.pending} {t('map.pending')} →
          </button>
        </div>
        <div className={styles.content} ref={contentRef} data-map-content="">
          {families.length === 0 ? (
            <div className={styles.empty}>
              <strong>{t('map.empty')}</strong>
              <span>{t('map.emptyHint')}</span>
            </div>
          ) : snap.mapView === 'forest' ? (
            <ForestView
              key={viewResetKey}
              families={families}
              t={t}
              activeId={activeId}
              onSelect={select}
              onOpen={open}
              defs={defs}
              scrollRoot={contentRef}
            />
          ) : snap.mapView === 'board' ? (
            <BoardView
              key={viewResetKey}
              rows={visibleRows}
              t={t}
              activeId={activeId}
              onSelect={select}
              onOpen={open}
              defs={defs}
              scrollRoot={contentRef}
            />
          ) : (
            <TimelineView
              key={viewResetKey}
              families={families}
              t={t}
              activeId={activeId}
              onSelect={select}
              onOpen={open}
              defs={defs}
              scrollRoot={contentRef}
            />
          )}
        </div>
        <div className={styles.archiveBar}>
          <IconArchive />
          <span>
            <strong>{archiveCount}</strong> {t('map.archived')}
          </span>
          <button
            type="button"
            onClick={() => store.setFilter({ showArchived: !snap.filters.showArchived })}
          >
            {snap.filters.showArchived ? t('map.hideArchived') : t('map.showArchived')}
          </button>
        </div>
      </section>

      <aside
        className={`${styles.inspector} ${inspectorDismissed ? styles.inspectorHidden : ''}`}
        data-map-inspector=""
      >
        <div className={styles.inspectorHead}>
          <span>{t('map.inspector')}</span>
          <Tooltip label={t('common.close')} side="top" delayMs={300} portal>
            <button
              className={styles.iconButton}
              type="button"
              aria-label={t('common.close')}
              onClick={() => {
                setInspectorDismissed(true)
                store.selectInspector(null)
              }}
            >
              <IconClose />
            </button>
          </Tooltip>
        </div>
        {active === undefined ? (
          <div className={styles.inspectorEmpty}>{t('map.selected')}</div>
        ) : (
          <div className={styles.inspectorScroll}>
            <div className={styles.inspectorMetaTop}>
              <StatusPill row={active} t={t} />
              <span>{formatRelative(active.updatedAt, t)}</span>
              {active.archived && <span>· {t('map.archived')}</span>}
            </div>
            <h2 className={styles.inspectorTitle}>{active.title}</h2>
            <div className={styles.inspectorSection}>
              <div className={styles.inspectorLabel}>
                <span>{t('map.tags')}</span>
                {active.tag !== undefined && (
                  <span>
                    {active.tag.source === 'manual' ? t('map.manualTag') : t('map.autoTag')}
                  </span>
                )}
              </div>
              {active.tag === undefined || selectedTagDef === undefined ? (
                <div className={styles.reason}>{t('map.noTag')}</div>
              ) : (
                <>
                  <div className={styles.tagRow}>
                    <TagChip
                      def={selectedTagDef}
                      confidence={active.tag.confidence}
                      source={active.tag.source}
                    />
                    <span className={styles.confidenceRow} style={{ flex: 1, marginTop: 0 }}>
                      <span>{Math.round(active.tag.confidence * 100)}%</span>
                      <span
                        className={styles.confidenceBar}
                        style={{ '--tag-color': selectedTagDef.color } as CSSProperties}
                      >
                        <span
                          className={styles.confidenceFill}
                          style={{ width: `${Math.round(active.tag.confidence * 100)}%` }}
                        />
                      </span>
                    </span>
                  </div>
                  {active.tag.candidates !== undefined && active.tag.candidates.length > 1 && (
                    <div style={{ marginTop: 8 }}>
                      {active.tag.candidates.slice(0, 3).map((candidate) => {
                        const candidateDef = defs.get(candidate.tagId)
                        if (candidateDef === undefined) return null
                        return (
                          <div className={styles.confidenceRow} key={candidate.tagId}>
                            <span style={{ width: 30 }}>{candidateDef.short}</span>
                            <span
                              className={styles.confidenceBar}
                              style={{ '--tag-color': candidateDef.color } as CSSProperties}
                            >
                              <span
                                className={styles.confidenceFill}
                                style={{ width: `${Math.round(candidate.confidence * 100)}%` }}
                              />
                            </span>
                            <span>{Math.round(candidate.confidence * 100)}%</span>
                          </div>
                        )
                      })}
                    </div>
                  )}
                  {active.tag.reason !== undefined && (
                    <div className={styles.reason}>
                      {t('map.reason')}：{active.tag.reason}
                    </div>
                  )}
                  {active.tag.source === 'auto' && (
                    <>
                      {active.tag.confidence < 0.8 && (
                        <div className={styles.reason} data-auto-tag-hint="">
                          {t('map.pendingHint')}
                        </div>
                      )}
                      <button
                        className={`${styles.primaryButton} ${styles.confirmTagButton}`}
                        type="button"
                        data-tag-confirm=""
                        onClick={() => {
                          if (active.tag !== undefined) {
                            void store.setTag(active.id, active.tag.tagId)
                          }
                        }}
                      >
                        {t('map.confirmTag')}
                      </button>
                    </>
                  )}
                </>
              )}
              <div className={styles.tagRow} style={{ marginTop: 9 }}>
                {snap.defs.map((def) => (
                  <button
                    key={def.id}
                    type="button"
                    className={`${styles.manualChip} ${active.tag?.tagId === def.id ? styles.manualChipActive : ''}`}
                    style={{ '--tag-color': def.color } as CSSProperties}
                    data-tag-chip={def.id}
                    onClick={() => void store.setTag(active.id, def.id)}
                  >
                    <span
                      className={styles.tagDot}
                      style={{ '--tag-color': def.color } as CSSProperties}
                    />
                    {def.label}
                  </button>
                ))}
                <Tooltip
                  label={
                    snap.offline
                      ? t('tag.offline')
                      : snap.state.customTags.length >= MAX_CUSTOM_TAGS
                        ? t('tag.limit')
                        : t('tag.new')
                  }
                  side="top"
                  delayMs={300}
                  maxWidth={280}
                  portal
                >
                  <button
                    className={styles.manualChip}
                    type="button"
                    data-tag-create=""
                    disabled={snap.offline || snap.state.customTags.length >= MAX_CUSTOM_TAGS}
                    onClick={openTagForm}
                  >
                    <IconPlus /> {t('tag.new')}
                  </button>
                </Tooltip>
                {active.tag !== undefined && (
                  <button
                    className={styles.manualChip}
                    type="button"
                    onClick={() => void store.setTag(active.id, null)}
                  >
                    {t('contextMenu.clear')}
                  </button>
                )}
              </div>
              {tagFormOpen && (
                <form
                  className={styles.tagEditor}
                  data-tag-editor=""
                  onSubmit={(event) => {
                    event.preventDefault()
                    void createTag()
                  }}
                >
                  <input
                    className={styles.tagInput}
                    data-tag-name=""
                    value={tagName}
                    maxLength={TAG_LABEL_MAX}
                    placeholder={t('tag.namePlaceholder')}
                    aria-label={t('tag.name')}
                    autoFocus
                    disabled={tagSaving}
                    onChange={(event) => setTagName(event.target.value)}
                  />
                  <div className={styles.tagPalette} role="group" aria-label={t('tag.color')}>
                    {TAG_COLORS.map((color) => (
                      <button
                        key={color}
                        className={`${styles.swatch} ${tagColor === color ? styles.swatchActive : ''}`}
                        type="button"
                        style={{ '--tag-color': color } as CSSProperties}
                        data-tag-color={color}
                        aria-label={color}
                        aria-pressed={tagColor === color}
                        disabled={tagSaving}
                        onClick={() => setTagColor(color)}
                      />
                    ))}
                  </div>
                  <div className={styles.tagEditorActions}>
                    <button
                      className={styles.primaryButton}
                      type="submit"
                      disabled={tagSaving || tagName.trim() === ''}
                    >
                      {tagSaving ? t('tag.saving') : t('tag.create')}
                    </button>
                    <button
                      className={styles.ghostButton}
                      type="button"
                      disabled={tagSaving}
                      onClick={() => {
                        setTagFormOpen(false)
                        setTagError(null)
                      }}
                    >
                      {t('common.cancel')}
                    </button>
                  </div>
                  {tagError !== null && (
                    <p className={styles.tagError} role="status" data-tag-error="">
                      {tagError}
                    </p>
                  )}
                </form>
              )}
            </div>
            <div className={styles.inspectorSection} data-inspector-activity="">
              <div className={styles.inspectorLabel}>{t('map.recent')}</div>
              {activityEvents.length === 0 ? (
                <div className={styles.activityEmpty} data-activity-empty="">
                  {t('map.activityEmpty')}
                </div>
              ) : (
                <div className={styles.activityList} role="list">
                  {activityEvents.map((event) => (
                    <div
                      key={event.key}
                      className={styles.activityRow}
                      role="listitem"
                      data-activity-row={event.key}
                    >
                      <span className={styles.activityDot} aria-hidden="true" />
                      <span className={styles.activityText}>{event.text}</span>
                      <span className={styles.activityTime} data-activity-time="">
                        {formatRelative(event.at, t)}
                      </span>
                    </div>
                  ))}
                </div>
              )}
            </div>
            <div className={styles.inspectorSection}>
              <div className={styles.inspectorLabel}>{t('map.details')}</div>
              <div className={styles.metaList}>
                <div className={styles.metaRow}>
                  <span className={styles.metaKey}>{t('map.workspace')}</span>
                  <span className={styles.metaValue}>{active.workspaceTitle}</span>
                </div>
                {active.cwd !== undefined && (
                  <div className={styles.metaRow}>
                    <span className={styles.metaKey}>{t('map.cwd')}</span>
                    <Tooltip label={active.cwd} onlyWhenClipped portal>
                      <span className={styles.metaValue}>{active.cwd}</span>
                    </Tooltip>
                  </div>
                )}
                <div className={styles.metaRow}>
                  <span className={styles.metaKey}>{t('map.lastActive')}</span>
                  <span className={styles.metaValue}>{formatRelative(active.updatedAt, t)}</span>
                </div>
                {active.subagentCount !== undefined && active.subagentCount > 0 && (
                  <Tooltip
                    label={t('map.subagentHint')}
                    side="top"
                    delayMs={300}
                    maxWidth={280}
                    portal
                  >
                    <div className={styles.metaRow}>
                      <span className={styles.metaKey}>{t('map.subagents')}</span>
                      <span className={styles.metaValue}>
                        {active.subagentCount} · {t('map.subagentMeta')}
                      </span>
                    </div>
                  </Tooltip>
                )}
              </div>
            </div>
            <div className={styles.inspectorSection}>
              <div className={styles.inspectorLabel}>
                <span>{t('map.branch')}</span>
                <span>
                  {activePath.length} {t('map.levelUnit')}
                </span>
              </div>
              <div className={styles.pathList}>
                {activePath.map((row, index) => (
                  <button
                    key={row.id}
                    type="button"
                    className={`${styles.pathRow} ${row.id === active.id ? styles.pathRowCurrent : ''}`}
                    onClick={() => select(row.id)}
                  >
                    <span className={styles.pathElbow}>{index === 0 ? '●' : '└'}</span>
                    <span className={styles.facetText}>{row.title}</span>
                  </button>
                ))}
              </div>
            </div>
            <div className={styles.actions}>
              <button
                className={styles.primaryButton}
                type="button"
                onClick={() => open(active.id)}
              >
                {t('map.open')}
              </button>
              <button
                className={styles.ghostButton}
                type="button"
                onClick={() => {
                  close()
                }}
              >
                {t('map.back')}
              </button>
            </div>
            {snap.offline && <div className={styles.reason}>{t('map.offline')}</div>}
          </div>
        )}
      </aside>
    </div>
  )
}
