import { useSyncExternalStore } from 'react'
import {
  BUILTIN_TAGS,
  DEFAULT_FILTERS,
  EMPTY_STATE,
  MAX_CUSTOM_TAGS,
  classifyLocal,
  type NavigationState,
  type RowFilters,
  type SavedView,
  type TagDef,
  type WorkspaceLike,
} from './model.js'
import type { LineageLink, LineagePayload } from '../lineage-contract.js'

export interface SessionInput {
  readonly id: string
  readonly title: string
  readonly cwd?: string
}

export type SidebarScope = 'all' | 'running' | 'today'

export interface NavigationSnapshot {
  readonly ready: boolean
  readonly offline: boolean
  readonly error: string | null
  readonly state: NavigationState
  readonly defs: readonly TagDef[]
  readonly paletteOpen: boolean
  readonly paletteQuery: string
  readonly paletteIndex: number
  readonly mapView: 'forest' | 'board' | 'timeline'
  readonly sidebarScope: SidebarScope
  readonly filters: RowFilters
  readonly inspectorId: string | null
  readonly lineage: Readonly<Record<string, LineageLink>>
}

interface Source<T> {
  getSnapshot(): T
  subscribe(listener: () => void): () => void
}

interface ApiPayload {
  state: NavigationState
  tags: TagDef[]
  /** /tags 写入成功后回带被创建/修改的标签，客户端据此立刻选中。 */
  tag?: TagDef
}

export class ApiError extends Error {
  constructor(
    readonly code: string,
    message: string,
  ) {
    super(message)
    this.name = 'ApiError'
  }
}

const LOCAL_KEY = 'dsh.session-navigation.state'
const API_BASE = '/session-navigation'

function isLocalView(view: SavedView): boolean {
  return view.id.startsWith('local-')
}

/**
 * host 路由未就绪（旧进程）或请求失败时保存的本地视图，始终并入状态；
 * 服务端返回的视图保持其后，避免客户端兜底数据被一次刷新抹掉。
 */
function mergeViews(server: readonly SavedView[], current: readonly SavedView[]): SavedView[] {
  const local = current.filter(isLocalView)
  if (local.length === 0) return [...server]
  const serverIds = new Set(server.map((view) => view.id))
  return [...local.filter((view) => !serverIds.has(view.id)), ...server]
}

function mergeDefs(custom: readonly TagDef[]): TagDef[] {
  const byId = new Map<string, TagDef>()
  for (const tag of [...BUILTIN_TAGS, ...custom]) byId.set(tag.id, tag)
  return [...byId.values()]
}

function readLocal(): NavigationState {
  try {
    const raw = localStorage.getItem(LOCAL_KEY)
    if (raw === null) return EMPTY_STATE
    const parsed = JSON.parse(raw) as Partial<NavigationState>
    return {
      version: 1,
      tags: typeof parsed.tags === 'object' && parsed.tags !== null ? parsed.tags : {},
      customTags: Array.isArray(parsed.customTags) ? parsed.customTags : [],
      views: Array.isArray(parsed.views) ? parsed.views : [],
    }
  } catch {
    return EMPTY_STATE
  }
}

function writeLocal(state: NavigationState): void {
  try {
    localStorage.setItem(LOCAL_KEY, JSON.stringify(state))
  } catch {
    // localStorage 不可用时只影响离线缓存，不影响页面。
  }
}

function isPayload(value: unknown): value is ApiPayload {
  if (typeof value !== 'object' || value === null) return false
  const payload = value as Partial<ApiPayload>
  return typeof payload.state === 'object' && payload.state !== null && Array.isArray(payload.tags)
}

async function api<T>(path: string, init?: RequestInit): Promise<T> {
  const response = await fetch(API_BASE + path, {
    ...init,
    credentials: 'same-origin',
    headers: { 'content-type': 'application/json', ...(init?.headers ?? {}) },
  })
  if (!response.ok) throw new ApiError(`http-${response.status}`, `HTTP ${response.status}`)
  const body = (await response.json()) as {
    ok?: boolean
    value?: unknown
    error?: { code?: string; message?: string }
  }
  if (body.ok !== true) {
    throw new ApiError(body.error?.code ?? 'unknown', body.error?.message ?? '请求失败')
  }
  return body.value as T
}

export class NavigationStore {
  private readonly listeners = new Set<() => void>()
  private readonly initial = readLocal()
  private snapshot: NavigationSnapshot = {
    ready: false,
    offline: false,
    error: null,
    state: this.initial,
    defs: mergeDefs(this.initial.customTags),
    paletteOpen: false,
    paletteQuery: '',
    paletteIndex: 0,
    mapView: 'forest',
    sidebarScope: 'all',
    filters: DEFAULT_FILTERS,
    inspectorId: null,
    lineage: {},
  }
  private classificationTimer: ReturnType<typeof setTimeout> | undefined
  private pendingSessions: readonly SessionInput[] = []
  private loading: Promise<void> | undefined
  private lineageLoading: Promise<void> | undefined

  readonly subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener)
    return () => this.listeners.delete(listener)
  }

  readonly getSnapshot = (): NavigationSnapshot => this.snapshot

  private emit(patch: Partial<NavigationSnapshot>): void {
    this.snapshot = { ...this.snapshot, ...patch }
    for (const listener of this.listeners) listener()
  }

  private adopt(payload: ApiPayload): void {
    const defs = mergeDefs(payload.tags)
    // 旧 host（尚未重载）返回的状态没有 views 字段；客户端自行补齐，避免整页崩溃。
    const serverViews = Array.isArray(payload.state.views) ? payload.state.views : null
    const state = {
      ...payload.state,
      views:
        serverViews === null
          ? [...this.snapshot.state.views]
          : mergeViews(serverViews, this.snapshot.state.views),
    }
    this.snapshot = {
      ...this.snapshot,
      ready: true,
      offline: false,
      error: null,
      state,
      defs,
    }
    writeLocal(state)
    for (const listener of this.listeners) listener()
  }

  async load(): Promise<void> {
    if (this.loading !== undefined) return this.loading
    this.loading = this.loadOnce()
    return this.loading
  }

  /**
   * 读取 host 扫描出的普通 fork 谱系；旧 host 没有该路由时静默保持空表。
   * force 让 host 绕过缓存重扫（会话列表一出现新分支就由入口调用）；
   * 单飞标记在请求结束后清掉，否则谱系永远停在启动那一次。
   */
  async loadLineage(force = false): Promise<void> {
    if (force && this.lineageLoading !== undefined) await this.lineageLoading
    const inflight = this.lineageLoading
    if (inflight !== undefined) return inflight
    const loading = this.fetchLineage(force)
    this.lineageLoading = loading
    try {
      await loading
    } finally {
      if (this.lineageLoading === loading) this.lineageLoading = undefined
    }
  }

  private async fetchLineage(force: boolean): Promise<void> {
    try {
      const payload = await api<LineagePayload>(force ? '/lineage?force=1' : '/lineage')
      if (
        typeof payload === 'object' &&
        payload !== null &&
        typeof payload.links === 'object' &&
        payload.links !== null
      ) {
        this.emit({ lineage: payload.links })
      }
    } catch {
      // 旧 host 或路由尚未热加载：普通 fork 仍按独立根显示。
    }
  }

  private async loadOnce(): Promise<void> {
    try {
      const payload = await api<ApiPayload>('/state')
      if (!isPayload(payload)) throw new Error('bad payload')
      this.adopt(payload)
    } catch (error) {
      this.emit({
        ready: true,
        offline: true,
        error: error instanceof Error ? error.message : '无法连接 host',
      })
    }
  }

  /** 会话列表变化时喂给分类器；同一批只发一次。 */
  syncSessions(sessions: readonly SessionInput[]): void {
    this.pendingSessions = sessions.slice(0, 500)
    if (this.classificationTimer !== undefined) clearTimeout(this.classificationTimer)
    this.classificationTimer = setTimeout(() => {
      this.classificationTimer = undefined
      void this.flushClassification()
    }, 650)
  }

  private async flushClassification(): Promise<void> {
    const sessions = this.pendingSessions
    if (sessions.length === 0) return
    if (this.snapshot.offline) {
      this.classifyOffline(sessions)
      return
    }
    try {
      const payload = await api<ApiPayload>('/classify', {
        method: 'POST',
        body: JSON.stringify({ sessions }),
      })
      if (!isPayload(payload)) throw new Error('bad payload')
      this.adopt(payload)
    } catch {
      this.emit({ offline: true })
      this.classifyOffline(sessions)
    }
  }

  private classifyOffline(sessions: readonly SessionInput[]): void {
    const tags = { ...this.snapshot.state.tags }
    let changed = false
    for (const session of sessions) {
      const existing = tags[session.id]
      if (existing?.source === 'manual') continue
      const classified = classifyLocal(session.title, session.cwd)
      if (existing !== undefined && existing.tagId === classified.tagId) continue
      tags[session.id] = { ...classified, source: 'auto', updatedAt: Date.now() }
      changed = true
    }
    if (!changed) return
    const state: NavigationState = { ...this.snapshot.state, tags }
    writeLocal(state)
    this.emit({ state })
  }

  async setTag(sessionId: string, tagId: string | null): Promise<void> {
    const previous = this.snapshot.state
    const tags = { ...previous.tags }
    if (tagId === null) delete tags[sessionId]
    else tags[sessionId] = { tagId, confidence: 1, source: 'manual', updatedAt: Date.now() }
    this.emit({ state: { ...previous, tags }, error: null })
    if (this.snapshot.offline) {
      writeLocal(this.snapshot.state)
      return
    }
    try {
      const payload = await api<ApiPayload>('/tag', {
        method: 'POST',
        body: JSON.stringify({ sessionId, tagId }),
      })
      if (!isPayload(payload)) throw new Error('bad payload')
      this.adopt(payload)
    } catch (error) {
      this.emit({
        state: previous,
        offline: true,
        error: error instanceof Error ? error.message : '标签保存失败',
      })
    }
  }

  /** 自定义标签定义需要 host 持久化；离线时明确报错，不制造只在本地存在的标签。 */
  async createTag(label: string, color: string): Promise<TagDef> {
    if (this.snapshot.offline) throw new ApiError('offline', 'host is offline')
    const trimmed = label.trim()
    if (trimmed === '') throw new ApiError('tag-invalid', 'label is required')
    if (this.snapshot.state.customTags.length >= MAX_CUSTOM_TAGS) {
      throw new ApiError('tag-limit', `at most ${MAX_CUSTOM_TAGS} custom tags`)
    }
    const payload = await api<ApiPayload>('/tags', {
      method: 'POST',
      body: JSON.stringify({ action: 'save', label: trimmed, color }),
    })
    if (!isPayload(payload) || payload.tag === undefined)
      throw new ApiError('unknown', 'bad payload')
    this.adopt(payload)
    return payload.tag
  }

  async updateTag(id: string, label: string, color: string): Promise<TagDef> {
    if (this.snapshot.offline) throw new ApiError('offline', 'host is offline')
    const trimmed = label.trim()
    if (trimmed === '') throw new ApiError('tag-invalid', 'label is required')
    const payload = await api<ApiPayload>('/tags', {
      method: 'POST',
      body: JSON.stringify({ action: 'save', id, label: trimmed, color }),
    })
    if (!isPayload(payload) || payload.tag === undefined)
      throw new ApiError('unknown', 'bad payload')
    this.adopt(payload)
    return payload.tag
  }

  async deleteTag(id: string): Promise<void> {
    if (this.snapshot.offline) throw new ApiError('offline', 'host is offline')
    const payload = await api<ApiPayload>('/tags', {
      method: 'POST',
      body: JSON.stringify({ action: 'delete', id }),
    })
    if (!isPayload(payload)) throw new ApiError('unknown', 'bad payload')
    this.adopt(payload)
  }

  async resetAuto(): Promise<void> {
    try {
      const payload = await api<ApiPayload>('/reset', { method: 'POST' })
      if (isPayload(payload)) this.adopt(payload)
    } catch {
      this.emit({ offline: true })
    }
  }

  async saveView(name: string): Promise<boolean> {
    const trimmed = name.trim().slice(0, 40)
    if (trimmed === '') return false
    const filters = { ...this.snapshot.filters }
    const localId = `local-${Date.now()}`
    const view: SavedView = { id: localId, name: trimmed, filters, createdAt: Date.now() }
    const optimistic = { ...this.snapshot.state, views: [view, ...this.snapshot.state.views] }
    writeLocal(optimistic)
    this.emit({ state: optimistic, error: null })
    if (this.snapshot.offline) return true
    try {
      const payload = await api<ApiPayload>('/views', {
        method: 'POST',
        body: JSON.stringify({ action: 'save', name: trimmed, filters }),
      })
      if (!isPayload(payload)) throw new Error('bad payload')
      // 服务端返回权威视图列表；先摘掉本地占位，避免同名同筛选出现两条。
      this.emit({
        state: {
          ...this.snapshot.state,
          views: this.snapshot.state.views.filter((item) => item.id !== localId),
        },
      })
      this.adopt(payload)
      return true
    } catch {
      // host 尚未重载到带 /views 路由的版本时，本地视图仍然可用并持久化在 localStorage。
      return true
    }
  }

  async deleteView(id: string): Promise<void> {
    const previous = this.snapshot.state
    const state = { ...previous, views: previous.views.filter((view) => view.id !== id) }
    writeLocal(state)
    this.emit({ state, error: null })
    if (this.snapshot.offline || id.startsWith('local-')) return
    try {
      const payload = await api<ApiPayload>('/views', {
        method: 'POST',
        body: JSON.stringify({ action: 'delete', id }),
      })
      if (!isPayload(payload)) throw new Error('bad payload')
      this.adopt(payload)
    } catch {
      // 本地已删除；host 路由不可用时不回滚，刷新后由服务端状态决定。
    }
  }

  openPalette(): void {
    this.emit({ paletteOpen: true, paletteQuery: '', paletteIndex: 0 })
  }

  closePalette(): void {
    this.emit({ paletteOpen: false })
  }

  togglePalette(): void {
    if (this.snapshot.paletteOpen) this.closePalette()
    else this.openPalette()
  }

  setPaletteQuery(query: string): void {
    this.emit({ paletteQuery: query, paletteIndex: 0 })
  }

  setPaletteIndex(index: number): void {
    this.emit({ paletteIndex: Math.max(0, index) })
  }

  setMapView(view: NavigationSnapshot['mapView']): void {
    this.emit({ mapView: view })
  }

  setSidebarScope(scope: SidebarScope): void {
    this.emit({ sidebarScope: scope })
  }

  setFilter(patch: Partial<RowFilters>): void {
    this.emit({ filters: { ...this.snapshot.filters, ...patch } })
  }

  selectInspector(sessionId: string | null): void {
    this.emit({ inspectorId: sessionId })
  }
}

export function useNavigation(store: NavigationStore): NavigationSnapshot {
  return useSyncExternalStore(store.subscribe, store.getSnapshot, store.getSnapshot)
}

export function useSource<T>(source: Source<T>): T {
  return useSyncExternalStore(
    (listener) => source.subscribe(listener),
    () => source.getSnapshot(),
    () => source.getSnapshot(),
  )
}

export function useWorkspaces(
  source: Source<{ items: readonly WorkspaceLike[] }>,
): readonly WorkspaceLike[] {
  return useSource(source).items
}
