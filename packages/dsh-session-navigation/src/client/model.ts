/** 浏览器侧视图模型：标签、会话行、分支森林、看板与时间线分组。 */

import type { LineageConfidence, LineageLink } from '../lineage-contract.js'

export {
  DEFAULT_TAG_COLOR,
  MAX_CUSTOM_TAGS,
  TAG_COLORS,
  TAG_LABEL_MAX,
  TAG_SHORT_MAX,
} from './tag-constants.js'

export interface TagDef {
  readonly id: string
  readonly label: string
  readonly short: string
  readonly color: string
}

export interface TagAssignment {
  readonly tagId: string
  readonly confidence: number
  readonly source: 'auto' | 'manual'
  readonly updatedAt: number
  readonly candidates?: readonly { tagId: string; confidence: number }[]
  readonly reason?: string
}

export interface NavigationState {
  readonly version: 1
  readonly tags: Readonly<Record<string, TagAssignment>>
  readonly customTags: readonly TagDef[]
  readonly views: readonly SavedView[]
}

export interface SavedViewFilters {
  readonly status: 'all' | 'running' | 'idle'
  readonly tagId: string | null
  readonly workspaceId: string | null
  readonly query: string
  readonly showArchived: boolean
}

export interface SavedView {
  readonly id: string
  readonly name: string
  readonly filters: SavedViewFilters
  readonly createdAt: number
}

export const BUILTIN_TAGS: readonly TagDef[] = [
  { id: 'dev', label: '开发', short: '开发', color: '#4d93f8' },
  { id: 'research', label: '调研', short: '调研', color: '#a78bfa' },
  { id: 'design', label: '设计', short: '设计', color: '#f2af63' },
  { id: 'ops', label: '运维', short: '运维', color: '#22c55e' },
  { id: 'writing', label: '写作', short: '写作', color: '#f25a5a' },
  { id: 'other', label: '其他', short: '其他', color: '#7f8287' },
]

export const EMPTY_STATE: NavigationState = { version: 1, tags: {}, customTags: [], views: [] }

export interface SessionLike {
  readonly id: string
  readonly title?: string
  readonly displayTitle: string
  readonly parentId?: string
  readonly cwd?: string
  /** 官方 0.3.0 追加了 rewind 来源；这里只关心是否 subagent，其余一律当普通会话。 */
  readonly origin?: string
  readonly running: boolean
  readonly blank: boolean
  readonly updatedAt: number
}

export interface WorkspaceLike {
  readonly workspaceId: string
  readonly path: string
  readonly title: string
  readonly sessionIds: readonly string[]
}

export interface SessionRow {
  readonly id: string
  readonly title: string
  readonly parentId?: string
  /** parentId 是否来自前缀推断（官方 parentId 缺省时才有值）。 */
  readonly parentInferred?: boolean
  readonly parentConfidence?: LineageConfidence
  /** 本会话内派生的子智能体数量；这些会话只计数，不进入 fork 树。 */
  readonly subagentCount?: number
  readonly cwd?: string
  readonly running: boolean
  readonly updatedAt: number
  readonly archived: boolean
  readonly workspaceId?: string
  readonly workspaceTitle: string
  readonly tag?: TagAssignment
}

export interface SessionFamily {
  readonly key: string
  readonly root: SessionRow
  readonly children: readonly SessionRow[]
  readonly all: readonly SessionRow[]
  readonly updatedAt: number
  readonly runningCount: number
}

export interface RowFilters {
  readonly tagId: string | null
  readonly workspaceId: string | null
  readonly status: 'all' | 'running' | 'idle'
  readonly query: string
  readonly showArchived: boolean
}

export const DEFAULT_FILTERS: RowFilters = {
  tagId: null,
  workspaceId: null,
  status: 'all',
  query: '',
  showArchived: false,
}

export function tagMapOf(defs: readonly TagDef[]): ReadonlyMap<string, TagDef> {
  return new Map(defs.map((tag) => [tag.id, tag]))
}

/** 兼容旧 state：兜底分类理由不再展示，同时去掉历史「命中：」前缀。 */
export function displayTag(tag: TagAssignment | undefined): TagAssignment | undefined {
  if (tag?.reason === undefined) return tag
  const reason = tag.reason.replace(/^命中：/, '').trim()
  if (reason === '' || reason.includes('没有命中') || reason.includes('先归入')) {
    const rest = { ...tag }
    delete rest.reason
    return rest
  }
  return reason === tag.reason ? tag : { ...tag, reason }
}

export function tagOf(
  state: NavigationState,
  defs: readonly TagDef[],
  sessionId: string,
): { def: TagDef; assignment: TagAssignment } | undefined {
  const assignment = displayTag(state.tags[sessionId])
  if (assignment === undefined) return undefined
  const def = tagMapOf(defs).get(assignment.tagId)
  return def === undefined ? undefined : { def, assignment }
}

/** 分类器兜底：host 路由不可用时也能得到稳定的标签。 */
export function classifyLocal(
  title: string,
  cwd?: string,
): {
  tagId: string
  confidence: number
  candidates: { tagId: string; confidence: number }[]
  reason?: string
} {
  const text = title.toLowerCase()
  const path = (cwd ?? '').replaceAll('\\', '/').toLowerCase()
  const rules: Array<[string, string[]]> = [
    [
      'dev',
      [
        '代码',
        'bug',
        '修复',
        '实现',
        '重构',
        '插件',
        '开发',
        '测试',
        '构建',
        'api',
        'react',
        'typescript',
        '报错',
        '函数',
        '组件',
      ],
    ],
    [
      'research',
      ['调研', '研究', '对比', '竞品', '方案', '选型', '评估', '分析', '探索', '原理', '机制'],
    ],
    [
      'design',
      ['设计', '高保真', '原型', '视觉', '布局', '交互', '配色', '字体', '界面', 'ui', 'ux', 'css'],
    ],
    [
      'ops',
      [
        '运维',
        '部署',
        '上线',
        '发布',
        '服务器',
        '日志',
        '监控',
        '配置',
        '环境',
        'docker',
        'nginx',
        'ci',
      ],
    ],
    [
      'writing',
      ['写作', '文档', '总结', '报告', '文章', '文案', '润色', '翻译', '笔记', '说明', 'readme'],
    ],
  ]
  const hits: Array<[string, number, string[]]> = []
  for (const [tagId, words] of rules) {
    const matched = words.filter((word) => text.includes(word))
    if (matched.length > 0) hits.push([tagId, matched.length, matched])
  }
  if (path.includes('/docs') || path.includes('/doc')) hits.push(['writing', 0.5, ['/docs']])
  if (path.includes('/design')) hits.push(['design', 0.5, ['/design']])
  if (path.includes('/src') || path.includes('/packages')) hits.push(['dev', 0.5, ['/src']])
  hits.sort((a, b) => b[1] - a[1])
  if (hits.length === 0) {
    return {
      tagId: 'other',
      confidence: 0.24,
      candidates: [{ tagId: 'other', confidence: 0.24 }],
    }
  }
  const total = hits.reduce((sum, [, score]) => sum + score, 0)
  const confidence = Math.min(0.96, 0.42 + (hits[0][1] / Math.max(total, 1)) * 0.5)
  return {
    tagId: hits[0][0],
    confidence: Math.round(confidence * 100) / 100,
    candidates: hits.slice(0, 3).map(([tagId, score]) => ({
      tagId,
      confidence: Math.round((score / Math.max(total, 1)) * confidence * 100) / 100,
    })),
    reason: hits[0][2].slice(0, 3).join('、'),
  }
}

/**
 * 把官方列表投影成地图行。
 * 空白行与 subagent 行不进入导航；subagent 只归到父会话的 subagentCount 上。
 */
export function buildRows(
  sessions: readonly SessionLike[],
  workspaces: readonly WorkspaceLike[],
  archived: readonly string[],
  state: NavigationState,
  defs: readonly TagDef[],
  labels?: { readonly untitled?: string; readonly noWorkspace?: string },
  lineage?: Readonly<Record<string, LineageLink>>,
): SessionRow[] {
  const archivedSet = new Set(archived)
  const workspaceBySession = new Map<string, WorkspaceLike>()
  for (const workspace of workspaces) {
    for (const id of workspace.sessionIds) {
      if (!workspaceBySession.has(id)) workspaceBySession.set(id, workspace)
    }
  }
  const byId = new Map(sessions.map((session) => [session.id, session]))
  // subagent 的 parentId 指向派发它的父会话；沿父链跳过 subagent，把数量归到最近的用户会话。
  const subagentCounts = new Map<string, number>()
  for (const session of sessions) {
    if (session.origin !== 'subagent' || session.parentId === undefined) continue
    const seen = new Set<string>()
    let cursor: string | undefined = session.parentId
    while (cursor !== undefined && !seen.has(cursor)) {
      seen.add(cursor)
      const parent = byId.get(cursor)
      if (parent === undefined) break
      if (parent.origin !== 'subagent') {
        subagentCounts.set(parent.id, (subagentCounts.get(parent.id) ?? 0) + 1)
        break
      }
      cursor = parent.parentId
    }
  }
  return sessions
    .filter((session) => !session.blank && session.origin !== 'subagent')
    .map((session) => {
      const workspace = workspaceBySession.get(session.id)
      const officialParentId = session.parentId
      const inferredParent = officialParentId === undefined ? lineage?.[session.id] : undefined
      const parentId =
        officialParentId ??
        (inferredParent !== undefined && inferredParent.parentId !== session.id
          ? inferredParent.parentId
          : undefined)
      const subagentCount = subagentCounts.get(session.id)
      return {
        id: session.id,
        title: session.title?.trim() || session.displayTitle || labels?.untitled || 'Untitled',
        ...(parentId === undefined ? {} : { parentId }),
        ...(inferredParent === undefined || parentId === undefined
          ? {}
          : { parentInferred: true, parentConfidence: inferredParent.confidence }),
        ...(subagentCount === undefined ? {} : { subagentCount }),
        ...(session.cwd === undefined ? {} : { cwd: session.cwd }),
        running: session.running,
        updatedAt: session.updatedAt,
        archived: archivedSet.has(session.id),
        ...(workspace === undefined
          ? {}
          : { workspaceId: workspace.workspaceId, workspaceTitle: workspace.title }),
        workspaceTitle: workspace?.title ?? labels?.noWorkspace ?? 'No workspace',
        ...(tagOf(state, defs, session.id) === undefined
          ? {}
          : { tag: displayTag(state.tags[session.id]) }),
      }
    })
    .sort((a, b) => b.updatedAt - a.updatedAt)
}

export function filterRows(
  rows: readonly SessionRow[],
  filters: RowFilters,
  defs: readonly TagDef[],
): SessionRow[] {
  const q = filters.query.trim().toLowerCase()
  const defMap = tagMapOf(defs)
  return rows.filter((row) => {
    if (!filters.showArchived && row.archived) return false
    if (filters.tagId !== null && row.tag?.tagId !== filters.tagId) return false
    if (filters.workspaceId !== null && row.workspaceId !== filters.workspaceId) return false
    if (filters.status === 'running' && !row.running) return false
    if (filters.status === 'idle' && row.running) return false
    if (q === '') return true
    const tagLabel = row.tag === undefined ? '' : (defMap.get(row.tag.tagId)?.label ?? '')
    return `${row.title} ${row.workspaceTitle} ${row.cwd ?? ''} ${tagLabel}`
      .toLowerCase()
      .includes(q)
  })
}

/** 以 parentId 建森林；父行不在当前过滤结果里时自然降级为根。 */
export function buildFamilies(rows: readonly SessionRow[]): SessionFamily[] {
  const byId = new Map(rows.map((row) => [row.id, row]))
  const children = new Map<string, SessionRow[]>()
  const roots: SessionRow[] = []
  for (const row of rows) {
    const parent = row.parentId === undefined ? undefined : byId.get(row.parentId)
    if (parent === undefined || parent.id === row.id) roots.push(row)
    else {
      const list = children.get(parent.id) ?? []
      list.push(row)
      children.set(parent.id, list)
    }
  }
  const sortRows = (a: SessionRow, b: SessionRow): number => b.updatedAt - a.updatedAt
  const collect = (row: SessionRow, seen: Set<string>): SessionRow[] => {
    if (seen.has(row.id)) return []
    seen.add(row.id)
    const kids = (children.get(row.id) ?? []).slice().sort(sortRows)
    return kids.flatMap((child) => [child, ...collect(child, seen)])
  }
  const families = roots.map((root) => {
    const all = [root, ...collect(root, new Set())]
    return {
      key: root.id,
      root,
      children: (children.get(root.id) ?? []).slice().sort(sortRows),
      all,
      updatedAt: Math.max(...all.map((row) => row.updatedAt)),
      runningCount: all.filter((row) => row.running).length,
    }
  })
  return families.sort((a, b) => b.updatedAt - a.updatedAt)
}

/**
 * 按族过滤：搜索命中任一成员就保留整族（含祖先），标签/工作区/状态按根会话判定。
 * 不能先过滤行再建族——父行没命中时子行会被误判成根。
 */
export function filterFamilies(
  families: readonly SessionFamily[],
  filters: RowFilters,
  defs: readonly TagDef[],
): SessionFamily[] {
  const q = filters.query.trim().toLowerCase()
  const defMap = tagMapOf(defs)
  return families.filter((family) => {
    const root = family.root
    if (filters.tagId !== null && root.tag?.tagId !== filters.tagId) return false
    if (filters.workspaceId !== null && root.workspaceId !== filters.workspaceId) return false
    if (filters.status === 'running' && family.runningCount === 0) return false
    if (filters.status === 'idle' && family.runningCount > 0) return false
    if (q === '') return true
    return family.all.some((row) => {
      const tagLabel = row.tag === undefined ? '' : (defMap.get(row.tag.tagId)?.label ?? '')
      const reason = row.tag?.reason ?? ''
      return `${row.title} ${row.workspaceTitle} ${row.cwd ?? ''} ${tagLabel} ${reason}`
        .toLowerCase()
        .includes(q)
    })
  })
}

export function branchPath(rows: readonly SessionRow[], id: string): SessionRow[] {
  const byId = new Map(rows.map((row) => [row.id, row]))
  const out: SessionRow[] = []
  const seen = new Set<string>()
  let current = byId.get(id)
  while (current !== undefined && !seen.has(current.id)) {
    seen.add(current.id)
    out.unshift(current)
    current = current.parentId === undefined ? undefined : byId.get(current.parentId)
  }
  return out
}

export function childCounts(rows: readonly SessionRow[]): ReadonlyMap<string, number> {
  const counts = new Map<string, number>()
  for (const row of rows) {
    if (row.parentId === undefined) continue
    counts.set(row.parentId, (counts.get(row.parentId) ?? 0) + 1)
  }
  return counts
}

export function tagCounts(
  rows: readonly SessionRow[],
  defs: readonly TagDef[],
): Array<{ def: TagDef; count: number }> {
  const counts = new Map<string, number>()
  for (const row of rows) {
    if (row.archived || row.tag === undefined) continue
    counts.set(row.tag.tagId, (counts.get(row.tag.tagId) ?? 0) + 1)
  }
  return defs.map((def) => ({ def, count: counts.get(def.id) ?? 0 }))
}

export interface TimelineGroup {
  readonly key: string
  readonly label: string
  readonly rows: readonly SessionRow[]
}

export function timelineGroups(rows: readonly SessionRow[], now = Date.now()): TimelineGroup[] {
  const startOfToday = new Date(now)
  startOfToday.setHours(0, 0, 0, 0)
  const today = startOfToday.getTime()
  const groups: TimelineGroup[] = [
    { key: 'today', label: 'map.today', rows: [] },
    { key: 'yesterday', label: 'map.yesterday', rows: [] },
    { key: 'week', label: 'map.week', rows: [] },
    { key: 'older', label: 'map.older', rows: [] },
  ]
  const byKey = new Map(groups.map((group) => [group.key, group]))
  for (const row of rows) {
    const key =
      row.updatedAt >= today
        ? 'today'
        : row.updatedAt >= today - 86_400_000
          ? 'yesterday'
          : row.updatedAt >= today - 7 * 86_400_000
            ? 'week'
            : 'older'
    const group = byKey.get(key)
    if (group !== undefined) (group.rows as SessionRow[]).push(row)
  }
  return groups.filter((group) => group.rows.length > 0)
}

export interface FamilyTimelineGroup {
  readonly key: 'today' | 'yesterday' | 'week' | 'older'
  readonly label: string
  readonly families: readonly SessionFamily[]
}

/** 时间线以族为单位分组：父/子不会因为各自 updatedAt 不同被拆到两个日期桶。 */
export function timelineFamilyGroups(
  families: readonly SessionFamily[],
  now = Date.now(),
): FamilyTimelineGroup[] {
  const startOfToday = new Date(now)
  startOfToday.setHours(0, 0, 0, 0)
  const today = startOfToday.getTime()
  const groups: FamilyTimelineGroup[] = [
    { key: 'today', label: 'map.today', families: [] },
    { key: 'yesterday', label: 'map.yesterday', families: [] },
    { key: 'week', label: 'map.week', families: [] },
    { key: 'older', label: 'map.older', families: [] },
  ]
  const byKey = new Map(groups.map((group) => [group.key, group]))
  for (const family of families) {
    const key =
      family.updatedAt >= today
        ? 'today'
        : family.updatedAt >= today - 86_400_000
          ? 'yesterday'
          : family.updatedAt >= today - 7 * 86_400_000
            ? 'week'
            : 'older'
    const group = byKey.get(key)
    if (group !== undefined) (group.families as SessionFamily[]).push(family)
  }
  return groups.filter((group) => group.families.length > 0)
}

export function boardColumns(
  rows: readonly SessionRow[],
): Array<{ key: 'running' | 'idle' | 'archived'; label: string; rows: SessionRow[] }> {
  return [
    {
      key: 'running',
      label: 'map.running',
      rows: rows.filter((row) => !row.archived && row.running),
    },
    { key: 'idle', label: 'map.idle', rows: rows.filter((row) => !row.archived && !row.running) },
    { key: 'archived', label: 'map.archived', rows: rows.filter((row) => row.archived) },
  ]
}

export function formatRelative(
  timestamp: number,
  t: (key: string) => string,
  now = Date.now(),
): string {
  const diff = Math.max(0, now - timestamp)
  const minutes = Math.floor(diff / 60_000)
  if (minutes < 1) return t('relative.justNow')
  if (minutes < 60) return `${minutes} ${t('relative.minutes')}`
  const hours = Math.floor(minutes / 60)
  if (hours < 24) return `${hours} ${t('relative.hours')}`
  const days = Math.floor(hours / 24)
  if (days < 30) return `${days} ${t('relative.days')}`
  return new Date(timestamp).toLocaleDateString(undefined, { month: 'numeric', day: 'numeric' })
}

export function statusOf(row: SessionRow): { key: 'running' | 'idle' | 'archived'; label: string } {
  if (row.archived) return { key: 'archived', label: '已归档' }
  return row.running ? { key: 'running', label: '进行中' } : { key: 'idle', label: '空闲' }
}
