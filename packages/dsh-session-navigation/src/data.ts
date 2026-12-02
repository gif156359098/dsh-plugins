/**
 * 会话导航的持久化模型：标签定义、会话到标签的分配，以及默认分类器。
 *
 * 插件不修改官方会话数据：标签只存在本插件自己的私有数据库里，
 * 官方会话标题、分组、顺序始终保持原样。
 */
import {
  DEFAULT_TAG_COLOR,
  MAX_CUSTOM_TAGS,
  TAG_LABEL_MAX,
  TAG_SHORT_MAX,
  isTagColor,
} from './client/tag-constants.js'

export type TagSource = 'auto' | 'manual'

export interface TagDef {
  readonly id: string
  readonly label: string
  /** 行内徽标的短标签，2–4 个字符。 */
  readonly short: string
  /** 标签色，同时用于行色条、徽标和地图分面。 */
  readonly color: string
}

export interface TagCandidate {
  readonly tagId: string
  readonly confidence: number
}

export interface TagAssignment {
  readonly tagId: string
  readonly confidence: number
  readonly source: TagSource
  readonly updatedAt: number
  readonly candidates?: readonly TagCandidate[]
  readonly reason?: string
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

export interface NavigationState {
  readonly version: 1
  readonly tags: Readonly<Record<string, TagAssignment>>
  readonly customTags: readonly TagDef[]
  readonly views: readonly SavedView[]
}

export const BUILTIN_TAGS: readonly TagDef[] = [
  { id: 'dev', label: '开发', short: '开发', color: '#4d93f8' },
  { id: 'research', label: '调研', short: '调研', color: '#a78bfa' },
  { id: 'design', label: '设计', short: '设计', color: '#f2af63' },
  { id: 'ops', label: '运维', short: '运维', color: '#22c55e' },
  { id: 'writing', label: '写作', short: '写作', color: '#f25a5a' },
  { id: 'other', label: '其他', short: '其他', color: '#7f8287' },
]

export const DEFAULT_STATE: NavigationState = { version: 1, tags: {}, customTags: [], views: [] }

const MAX_ASSIGNMENTS = 5000
const MAX_VIEWS = 24
const VIEW_NAME_MAX = 40

function recordOf(value: unknown): Record<string, unknown> {
  return typeof value === 'object' && value !== null ? (value as Record<string, unknown>) : {}
}

function textOf(value: unknown): string | undefined {
  return typeof value === 'string' ? value : undefined
}

function finiteConfidence(value: unknown, fallback: number): number {
  return typeof value === 'number' && Number.isFinite(value)
    ? Math.min(1, Math.max(0, value))
    : fallback
}

/** 官方 tag 定义（内建 + 用户扩展），去重并补齐默认色。 */
export function tagDefs(state: NavigationState): readonly TagDef[] {
  const seen = new Set<string>()
  const out: TagDef[] = []
  for (const tag of [...BUILTIN_TAGS, ...state.customTags]) {
    if (tag.id === '' || seen.has(tag.id)) continue
    seen.add(tag.id)
    out.push(tag)
  }
  return out
}

export function hasTag(state: NavigationState, tagId: string): boolean {
  return tagDefs(state).some((tag) => tag.id === tagId)
}

/** 把任意磁盘内容收敛成合法状态；坏字段静默丢弃，不让插件因一个脏字段缺席。 */
export function normalizeState(raw: unknown): NavigationState {
  const source = recordOf(raw)
  const customTags: TagDef[] = []
  const seenTags = new Set<string>()
  const rawTags = Array.isArray(source.customTags) ? source.customTags : []
  for (const item of rawTags) {
    if (customTags.length >= MAX_CUSTOM_TAGS) break
    const tag = recordOf(item)
    const id = textOf(tag.id)?.trim()
    const label = textOf(tag.label)?.trim()
    if (id === undefined || label === undefined || id === '' || label === '') continue
    if (seenTags.has(id) || BUILTIN_TAGS.some((builtin) => builtin.id === id)) continue
    seenTags.add(id)
    const short = textOf(tag.short)?.trim().slice(0, TAG_SHORT_MAX) || label.slice(0, TAG_SHORT_MAX)
    const color = textOf(tag.color)?.trim()
    customTags.push({
      id,
      label: label.slice(0, TAG_LABEL_MAX),
      short,
      color: color !== undefined && isTagColor(color) ? color : DEFAULT_TAG_COLOR,
    })
  }

  const tags: Record<string, TagAssignment> = {}
  const rawAssignments = recordOf(source.tags)
  for (const [sessionId, value] of Object.entries(rawAssignments)) {
    if (Object.keys(tags).length >= MAX_ASSIGNMENTS) break
    if (sessionId === '') continue
    const item = recordOf(value)
    const tagId = textOf(item.tagId)
    if (
      tagId === undefined ||
      (!BUILTIN_TAGS.some((tag) => tag.id === tagId) && !customTags.some((tag) => tag.id === tagId))
    )
      continue
    const sourceName = item.source === 'manual' ? 'manual' : 'auto'
    const candidates: TagCandidate[] = []
    for (const candidate of Array.isArray(item.candidates) ? item.candidates : []) {
      const c = recordOf(candidate)
      const cid = textOf(c.tagId)
      if (cid === undefined) continue
      candidates.push({ tagId: cid, confidence: finiteConfidence(c.confidence, 0) })
    }
    const rawReason = textOf(item.reason)
      ?.replace(/^命中：/, '')
      .trim()
    // 旧版本会把「没有命中/先归入其他」写成判断依据；这些是兜底噪声，不再当作摘要展示。
    const reason =
      rawReason === undefined ||
      rawReason === '' ||
      rawReason.includes('没有命中') ||
      rawReason.includes('先归入')
        ? undefined
        : rawReason
    tags[sessionId] = {
      tagId,
      confidence: finiteConfidence(item.confidence, sourceName === 'manual' ? 1 : 0.5),
      source: sourceName,
      updatedAt:
        typeof item.updatedAt === 'number' && Number.isFinite(item.updatedAt)
          ? item.updatedAt
          : Date.now(),
      ...(candidates.length === 0 ? {} : { candidates }),
      ...(reason === undefined ? {} : { reason }),
    }
  }
  const views: SavedView[] = []
  const seenViews = new Set<string>()
  for (const item of Array.isArray(source.views) ? source.views : []) {
    if (views.length >= MAX_VIEWS) break
    const record = recordOf(item)
    const id = textOf(record.id)?.trim()
    const name = textOf(record.name)?.trim()
    if (id === undefined || name === undefined || id === '' || name === '' || seenViews.has(id))
      continue
    seenViews.add(id)
    const filters = recordOf(record.filters)
    const status =
      filters.status === 'running' || filters.status === 'idle' ? filters.status : 'all'
    views.push({
      id,
      name: name.slice(0, VIEW_NAME_MAX),
      filters: {
        status,
        tagId: typeof filters.tagId === 'string' ? filters.tagId.slice(0, 80) : null,
        workspaceId:
          typeof filters.workspaceId === 'string' ? filters.workspaceId.slice(0, 120) : null,
        query: typeof filters.query === 'string' ? filters.query.slice(0, 120) : '',
        showArchived: filters.showArchived === true,
      },
      createdAt:
        typeof record.createdAt === 'number' && Number.isFinite(record.createdAt)
          ? record.createdAt
          : Date.now(),
    })
  }
  return { version: 1, tags, customTags, views }
}

export interface ClassifiedSession {
  readonly tagId: string
  readonly confidence: number
  readonly candidates: readonly TagCandidate[]
  readonly reason?: string
}

interface Rule {
  readonly tagId: string
  readonly words: readonly string[]
  readonly weight: number
}

// 关键词规则只做「打标签」，从不决定分组或搬运会话；结果始终可被用户手动纠正。
const RULES: readonly Rule[] = [
  {
    tagId: 'dev',
    weight: 1,
    words: [
      '代码',
      'bug',
      '修复',
      '实现',
      '重构',
      '接口',
      '插件',
      '开发',
      '调试',
      '测试',
      '编译',
      '构建',
      'api',
      'sdk',
      'react',
      'typescript',
      'tsx',
      'npm',
      'pnpm',
      'git',
      'commit',
      'pr',
      'merge',
      '函数',
      '组件',
      '前端',
      '后端',
      '数据库',
      '脚本',
      '报错',
      '异常',
      'typecheck',
      'lint',
    ],
  },
  {
    tagId: 'research',
    weight: 1,
    words: [
      '调研',
      '研究',
      '对比',
      '竞品',
      '方案',
      '选型',
      '评估',
      '分析',
      '可行性',
      '探索',
      '资料',
      '论文',
      '原理',
      '机制',
      '调查',
      'benchmark',
      'research',
      'explore',
      '比较',
      '优劣',
    ],
  },
  {
    tagId: 'design',
    weight: 1,
    words: [
      '设计',
      '高保真',
      '原型',
      '线框',
      '视觉',
      '布局',
      '交互',
      '配色',
      '字体',
      '图标',
      '界面',
      'ui',
      'ux',
      'figma',
      'css',
      '样式',
      '动效',
      '画布',
      'artboard',
      'mockup',
      'design',
    ],
  },
  {
    tagId: 'ops',
    weight: 1,
    words: [
      '运维',
      '部署',
      '上线',
      '发布',
      '服务器',
      '日志',
      '监控',
      '告警',
      '配置',
      '环境',
      '端口',
      'docker',
      'nginx',
      'ci',
      'cd',
      'release',
      'deploy',
      'production',
      '回滚',
      '证书',
      '域名',
    ],
  },
  {
    tagId: 'writing',
    weight: 1,
    words: [
      '写作',
      '文档',
      '总结',
      '报告',
      '文章',
      '文案',
      '润色',
      '翻译',
      '笔记',
      '说明',
      'readme',
      '方案书',
      '演讲稿',
      'prd',
      '需求文档',
      '整理',
      '撰写',
      'draft',
      'write',
      'doc',
    ],
  },
]

/** 本地可解释分类器：关键词 + 目录提示，返回标签、置信度与候选。 */
export function classifySession(title: string, cwd?: string): ClassifiedSession {
  const text = title.trim().toLowerCase()
  const path = (cwd ?? '').replaceAll('\\', '/').toLowerCase()
  const scores = new Map<string, number>()
  const hits = new Map<string, string[]>()
  for (const rule of RULES) {
    let score = 0
    const matched: string[] = []
    for (const word of rule.words) {
      if (text.includes(word)) {
        score += word.length >= 4 ? rule.weight * 1.4 : rule.weight
        matched.push(word)
      }
    }
    if (score > 0) {
      scores.set(rule.tagId, score)
      hits.set(rule.tagId, matched)
    }
  }
  const pathHints: Array<[string, string]> = [
    ['/docs', 'writing'],
    ['/doc', 'writing'],
    ['/design', 'design'],
    ['/packages', 'dev'],
    ['/src', 'dev'],
    ['/server', 'ops'],
    ['/deploy', 'ops'],
    ['/ops', 'ops'],
  ]
  for (const [needle, tagId] of pathHints) {
    if (path.includes(needle)) {
      scores.set(tagId, (scores.get(tagId) ?? 0) + 0.5)
      if (!hits.has(tagId)) hits.set(tagId, [needle])
    }
  }
  const ranked = [...scores.entries()].sort((a, b) => b[1] - a[1])
  if (ranked.length === 0) {
    return {
      tagId: 'other',
      confidence: 0.24,
      candidates: [{ tagId: 'other', confidence: 0.24 }],
    }
  }
  const total = ranked.reduce((sum, [, value]) => sum + value, 0)
  const topScore = ranked[0]?.[1] ?? 0
  const confidence = Math.min(0.96, 0.42 + (topScore / Math.max(total, 1)) * 0.5)
  const candidates = ranked.slice(0, 3).map(([tagId, value]) => ({
    tagId,
    confidence: Math.round((value / Math.max(total, 1)) * confidence * 100) / 100,
  }))
  const top = ranked[0]?.[0] ?? 'other'
  const matched = hits.get(top) ?? []
  return {
    tagId: top,
    confidence: Math.round(confidence * 100) / 100,
    candidates,
    ...(matched.length === 0 ? {} : { reason: matched.slice(0, 3).join('、') }),
  }
}

export interface ClassifyInput {
  readonly id: string
  readonly title: string
  readonly cwd?: string
}

/** 只给「没有手动标签」的会话写自动标签；返回是否发生了写入。 */
export function mergeClassifications(
  state: NavigationState,
  sessions: readonly ClassifyInput[],
): { state: NavigationState; changed: boolean } {
  const tags: Record<string, TagAssignment> = { ...state.tags }
  let changed = false
  let count = 0
  for (const session of sessions) {
    if (count >= MAX_ASSIGNMENTS) break
    if (session.id === '') continue
    const existing = tags[session.id]
    if (existing?.source === 'manual') continue
    count++
    const classified = classifySession(session.title ?? '', session.cwd)
    if (
      existing !== undefined &&
      existing.tagId === classified.tagId &&
      Math.abs(existing.confidence - classified.confidence) < 0.02
    )
      continue
    tags[session.id] = {
      tagId: classified.tagId,
      confidence: classified.confidence,
      source: 'auto',
      updatedAt: Date.now(),
      candidates: classified.candidates,
      reason: classified.reason,
    }
    changed = true
  }
  return { state: changed ? { ...state, tags } : state, changed }
}

/** 手动设置/清除标签；tagId 为 null 即清除。 */
export function applyManualTag(
  state: NavigationState,
  sessionId: string,
  tagId: string | null,
): NavigationState {
  const tags = { ...state.tags }
  if (tagId === null) delete tags[sessionId]
  else tags[sessionId] = { tagId, confidence: 1, source: 'manual', updatedAt: Date.now() }
  return { ...state, tags }
}

export function resetAutoTags(state: NavigationState): NavigationState {
  const tags: Record<string, TagAssignment> = {}
  for (const [id, assignment] of Object.entries(state.tags)) {
    if (assignment.source === 'manual') tags[id] = assignment
  }
  return { ...state, tags }
}

/** 追加一个自定义标签；上限与 id 冲突在这里兜底，路由负责给出可读错误。 */
export function addCustomTag(state: NavigationState, tag: TagDef): NavigationState {
  if (state.customTags.length >= MAX_CUSTOM_TAGS) return state
  if (tagDefs(state).some((item) => item.id === tag.id)) return state
  return { ...state, customTags: [...state.customTags, tag] }
}

/** 改名/换色只作用于自定义标签；id 永远不变，短标签随名称重算。 */
export function updateCustomTag(
  state: NavigationState,
  id: string,
  patch: { readonly label?: string; readonly color?: string },
): NavigationState {
  let changed = false
  const customTags = state.customTags.map((tag) => {
    if (tag.id !== id) return tag
    changed = true
    const label = patch.label?.trim().slice(0, TAG_LABEL_MAX) || tag.label
    const color = patch.color !== undefined && isTagColor(patch.color) ? patch.color : tag.color
    return { ...tag, label, short: label.slice(0, TAG_SHORT_MAX), color }
  })
  return changed ? { ...state, customTags } : state
}

/** 删除自定义标签，同时清掉会话分配与保存视图里指向它的筛选，避免留下悬空标记。 */
export function removeCustomTag(state: NavigationState, id: string): NavigationState {
  const customTags = state.customTags.filter((tag) => tag.id !== id)
  if (customTags.length === state.customTags.length) return state
  const tags = Object.fromEntries(
    Object.entries(state.tags).filter(([, assignment]) => assignment.tagId !== id),
  )
  const views = state.views.map((view) =>
    view.filters.tagId === id ? { ...view, filters: { ...view.filters, tagId: null } } : view,
  )
  return { ...state, customTags, tags, views }
}

export function addSavedView(state: NavigationState, view: SavedView): NavigationState {
  return { ...state, views: [view, ...state.views].slice(0, MAX_VIEWS) }
}

export function removeSavedView(state: NavigationState, id: string): NavigationState {
  return { ...state, views: state.views.filter((view) => view.id !== id) }
}
