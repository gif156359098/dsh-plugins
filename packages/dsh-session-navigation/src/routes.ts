import type { IncomingMessage, ServerResponse } from 'node:http'
import { randomUUID } from 'node:crypto'
import {
  addCustomTag,
  addSavedView,
  applyManualTag,
  hasTag,
  mergeClassifications,
  normalizeState,
  removeCustomTag,
  removeSavedView,
  resetAutoTags,
  tagDefs,
  updateCustomTag,
  type ClassifyInput,
  type NavigationState,
  type TagDef,
} from './data.js'
import {
  DEFAULT_TAG_COLOR,
  MAX_CUSTOM_TAGS,
  TAG_LABEL_MAX,
  TAG_SHORT_MAX,
  isTagColor,
} from './client/tag-constants.js'
import type { LineagePayload } from './lineage-contract.js'

const MAX_BODY_BYTES = 1 << 20
const MAX_SESSIONS = 500

function readBody(req: IncomingMessage, maxBytes = MAX_BODY_BYTES): Promise<string> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = []
    let size = 0
    req.on('data', (chunk: Buffer) => {
      size += chunk.length
      if (size > maxBytes) {
        req.destroy()
        reject(new Error('body too large'))
        return
      }
      chunks.push(chunk)
    })
    req.on('end', () => resolve(Buffer.concat(chunks).toString('utf8')))
    req.on('error', reject)
  })
}

function sendJson(res: ServerResponse, body: unknown, status = 200): void {
  res.writeHead(status, {
    'content-type': 'application/json; charset=utf-8',
    'cache-control': 'no-store',
  })
  res.end(JSON.stringify(body))
}

function sendError(res: ServerResponse, code: string, message: string, status = 200): void {
  sendJson(res, { ok: false, error: { code, message } }, status)
}

async function parseBody(req: IncomingMessage, res: ServerResponse): Promise<unknown> {
  try {
    const text = await readBody(req)
    if (text.length === 0) return {}
    try {
      return JSON.parse(text)
    } catch {
      sendError(res, 'bad-request', 'invalid JSON body')
      return undefined
    }
  } catch {
    sendError(res, 'bad-request', 'invalid request body')
    return undefined
  }
}

function recordOf(value: unknown): Record<string, unknown> {
  return typeof value === 'object' && value !== null ? (value as Record<string, unknown>) : {}
}

export interface NavigationRoutes {
  current(): NavigationState
  update(next: NavigationState): Promise<NavigationState>
  /** 自动分类开关；关闭时 classify 端点只回当前状态，不写入。 */
  autoEnabled(): boolean
  /** 普通 fork 的同源推断；force 绕过 host 缓存重扫（新建分支后调用）。失败时调用方应降级为空结果。 */
  lineage(force?: boolean): Promise<LineagePayload>
}

function payloadOf(state: NavigationState): unknown {
  return { state, tags: tagDefs(state) }
}

function hasDuplicateLabel(state: NavigationState, label: string, exceptId?: string): boolean {
  const needle = label.toLocaleLowerCase()
  return tagDefs(state).some(
    (tag) => tag.id !== exceptId && tag.label.toLocaleLowerCase() === needle,
  )
}

function customTagOf(state: NavigationState, id: string): TagDef | undefined {
  return state.customTags.find((tag) => tag.id === id)
}

export function routeState(routes: NavigationRoutes) {
  return async (req: IncomingMessage, res: ServerResponse): Promise<void> => {
    if (req.method !== 'GET') {
      sendError(res, 'method-not-allowed', 'method not allowed', 405)
      return
    }
    sendJson(res, { ok: true, value: payloadOf(routes.current()) })
  }
}

export function routeTag(routes: NavigationRoutes) {
  return async (req: IncomingMessage, res: ServerResponse): Promise<void> => {
    if (req.method !== 'POST') {
      sendError(res, 'method-not-allowed', 'method not allowed', 405)
      return
    }
    const parsed = await parseBody(req, res)
    if (parsed === undefined) return
    const body = recordOf(parsed)
    const sessionId = typeof body.sessionId === 'string' ? body.sessionId.slice(0, 200) : ''
    if (sessionId === '') {
      sendError(res, 'bad-request', 'sessionId is required')
      return
    }
    const rawTag = body.tagId
    if (rawTag !== null && rawTag !== undefined && typeof rawTag !== 'string') {
      sendError(res, 'bad-request', 'tagId must be a string or null')
      return
    }
    const tagId = rawTag === null || rawTag === undefined ? null : rawTag
    if (tagId !== null && !hasTag(routes.current(), tagId)) {
      sendError(res, 'bad-request', `unknown tag: ${tagId}`)
      return
    }
    const next = applyManualTag(routes.current(), sessionId, tagId)
    sendJson(res, { ok: true, value: payloadOf(await routes.update(next)) })
  }
}

export function routeTags(routes: NavigationRoutes) {
  return async (req: IncomingMessage, res: ServerResponse): Promise<void> => {
    if (req.method !== 'POST') {
      sendError(res, 'method-not-allowed', 'method not allowed', 405)
      return
    }
    const parsed = await parseBody(req, res)
    if (parsed === undefined) return
    const body = recordOf(parsed)
    const action = body.action
    if (action !== 'save' && action !== 'delete') {
      sendError(res, 'bad-request', 'action must be save or delete')
      return
    }
    const state = routes.current()
    const rawId = typeof body.id === 'string' ? body.id.trim() : ''
    if (action === 'delete') {
      if (rawId === '') {
        sendError(res, 'bad-request', 'id is required')
        return
      }
      if (!customTagOf(state, rawId)) {
        const builtin = tagDefs(state).some((tag) => tag.id === rawId)
        sendError(
          res,
          builtin ? 'tag-builtin' : 'tag-unknown',
          builtin ? 'builtin tags cannot be removed' : `unknown tag: ${rawId}`,
        )
        return
      }
      const next = normalizeState(removeCustomTag(state, rawId))
      sendJson(res, { ok: true, value: payloadOf(await routes.update(next)) })
      return
    }

    const rawLabel = typeof body.label === 'string' ? body.label.trim() : ''
    const rawColor = typeof body.color === 'string' ? body.color.trim() : undefined
    if (rawLabel === '' && rawId === '') {
      sendError(res, 'tag-invalid', 'label is required')
      return
    }
    if (rawColor !== undefined && !isTagColor(rawColor)) {
      sendError(res, 'tag-invalid', 'color must be #rrggbb')
      return
    }
    const label = rawLabel.slice(0, TAG_LABEL_MAX)
    if (label === '' && rawId === '') {
      sendError(res, 'tag-invalid', 'label is required')
      return
    }
    if (hasDuplicateLabel(state, label, rawId === '' ? undefined : rawId)) {
      sendError(res, 'tag-duplicate', `tag already exists: ${label}`)
      return
    }
    if (rawId === '') {
      if (state.customTags.length >= MAX_CUSTOM_TAGS) {
        sendError(res, 'tag-limit', `at most ${MAX_CUSTOM_TAGS} custom tags`)
        return
      }
      let tagId = `custom-${randomUUID().slice(0, 8)}`
      while (hasTag(state, tagId)) tagId = `custom-${randomUUID().slice(0, 8)}`
      const tag: TagDef = {
        id: tagId,
        label,
        short: label.slice(0, TAG_SHORT_MAX),
        color: rawColor ?? DEFAULT_TAG_COLOR,
      }
      const next = normalizeState(addCustomTag(state, tag))
      const saved = tagDefs(next).find((item) => item.id === tagId)
      sendJson(res, {
        ok: true,
        value: { ...(payloadOf(await routes.update(next)) as object), tag: saved },
      })
      return
    }

    if (!customTagOf(state, rawId)) {
      const builtin = tagDefs(state).some((tag) => tag.id === rawId)
      sendError(
        res,
        builtin ? 'tag-builtin' : 'tag-unknown',
        builtin ? 'builtin tags cannot be renamed' : `unknown tag: ${rawId}`,
      )
      return
    }
    const next = normalizeState(
      updateCustomTag(state, rawId, {
        ...(label === '' ? {} : { label }),
        ...(rawColor === undefined ? {} : { color: rawColor }),
      }),
    )
    const saved = tagDefs(next).find((item) => item.id === rawId)
    sendJson(res, {
      ok: true,
      value: { ...(payloadOf(await routes.update(next)) as object), tag: saved },
    })
  }
}

export function routeClassify(routes: NavigationRoutes) {
  return async (req: IncomingMessage, res: ServerResponse): Promise<void> => {
    if (req.method !== 'POST') {
      sendError(res, 'method-not-allowed', 'method not allowed', 405)
      return
    }
    const parsed = await parseBody(req, res)
    if (parsed === undefined) return
    if (!routes.autoEnabled()) {
      sendJson(res, { ok: true, value: payloadOf(routes.current()) })
      return
    }
    const body = recordOf(parsed)
    const rawSessions = Array.isArray(body.sessions) ? body.sessions : []
    const sessions: ClassifyInput[] = []
    for (const item of rawSessions.slice(0, MAX_SESSIONS)) {
      const session = recordOf(item)
      const id = typeof session.id === 'string' ? session.id : ''
      if (id === '') continue
      const title = typeof session.title === 'string' ? session.title.slice(0, 300) : ''
      const cwd = typeof session.cwd === 'string' ? session.cwd.slice(0, 500) : undefined
      sessions.push({ id, title, ...(cwd === undefined ? {} : { cwd }) })
    }
    const merged = mergeClassifications(routes.current(), sessions)
    const next = merged.changed ? await routes.update(merged.state) : merged.state
    sendJson(res, { ok: true, value: payloadOf(next) })
  }
}

export function routeReset(routes: NavigationRoutes) {
  return async (req: IncomingMessage, res: ServerResponse): Promise<void> => {
    if (req.method !== 'POST') {
      sendError(res, 'method-not-allowed', 'method not allowed', 405)
      return
    }
    const next = normalizeState(resetAutoTags(routes.current()))
    sendJson(res, { ok: true, value: payloadOf(await routes.update(next)) })
  }
}

export function routeViews(routes: NavigationRoutes) {
  return async (req: IncomingMessage, res: ServerResponse): Promise<void> => {
    if (req.method !== 'POST') {
      sendError(res, 'method-not-allowed', 'method not allowed', 405)
      return
    }
    const parsed = await parseBody(req, res)
    if (parsed === undefined) return
    const body = recordOf(parsed)
    if (body.action === 'delete') {
      const id = typeof body.id === 'string' ? body.id : ''
      if (id === '') {
        sendError(res, 'bad-request', 'id is required')
        return
      }
      const next = normalizeState(removeSavedView(routes.current(), id))
      sendJson(res, { ok: true, value: payloadOf(await routes.update(next)) })
      return
    }
    if (body.action !== 'save') {
      sendError(res, 'bad-request', 'action must be save or delete')
      return
    }
    const name = typeof body.name === 'string' ? body.name.trim() : ''
    if (name === '') {
      sendError(res, 'bad-request', 'name is required')
      return
    }
    const filters = recordOf(body.filters)
    const next = normalizeState(
      addSavedView(routes.current(), {
        id: randomUUID(),
        name: name.slice(0, 40),
        filters: {
          status:
            filters.status === 'running' || filters.status === 'idle' ? filters.status : 'all',
          tagId: typeof filters.tagId === 'string' ? filters.tagId : null,
          workspaceId: typeof filters.workspaceId === 'string' ? filters.workspaceId : null,
          query: typeof filters.query === 'string' ? filters.query : '',
          showArchived: filters.showArchived === true,
        },
        createdAt: Date.now(),
      }),
    )
    sendJson(res, { ok: true, value: payloadOf(await routes.update(next)) })
  }
}

export function routeLineage(routes: NavigationRoutes) {
  return async (req: IncomingMessage, res: ServerResponse): Promise<void> => {
    if (req.method !== 'GET') {
      sendError(res, 'method-not-allowed', 'method not allowed', 405)
      return
    }
    // 新建分支后客户端会带 ?force=1 重拉：host 侧缓存 TTL 只有 30s，不绕过去就还是旧树。
    const force = new URL(req.url ?? '/', 'http://localhost').searchParams.get('force') === '1'
    try {
      sendJson(res, { ok: true, value: await routes.lineage(force) })
    } catch (error) {
      sendError(
        res,
        'lineage-unavailable',
        error instanceof Error ? error.message : 'lineage unavailable',
      )
    }
  }
}

export type EffectScope = (callback: () => () => void, label?: string) => unknown

export interface RouteWebServer {
  register(route: {
    kind: 'exact'
    path: string
    handler: (req: IncomingMessage, res: ServerResponse) => void
  }): () => void
}

/** 所有路由都挂到 fiber 的 effect scope，fiber 卸载时自动注销。 */
export function registerNavigationRoutes(
  effect: EffectScope,
  webServer: RouteWebServer,
  routes: NavigationRoutes,
): void {
  const mount = (path: string, handler: (req: IncomingMessage, res: ServerResponse) => void) => {
    effect(
      () => webServer.register({ kind: 'exact', path, handler }),
      `dsh-session-navigation: ${path}`,
    )
  }
  mount('/session-navigation/state', routeState(routes))
  mount('/session-navigation/tag', routeTag(routes))
  mount('/session-navigation/tags', routeTags(routes))
  mount('/session-navigation/classify', routeClassify(routes))
  mount('/session-navigation/reset', routeReset(routes))
  mount('/session-navigation/views', routeViews(routes))
  mount('/session-navigation/lineage', routeLineage(routes))
}
