import { Readable } from 'node:stream'
import type { IncomingMessage, ServerResponse } from 'node:http'
import { describe, expect, it } from 'vitest'
import { DEFAULT_STATE, type NavigationState } from '../src/data.js'
import { routeLineage, routeTags, routeViews, type NavigationRoutes } from '../src/routes.js'

interface Captured {
  status: number
  body: string
}

function makeRes(): ServerResponse & Captured {
  const captured = { status: 0, body: '' }
  return Object.assign(captured, {
    writeHead(status: number) {
      captured.status = status
      return this
    },
    end(chunk?: string) {
      captured.body = chunk ?? ''
      return this
    },
  }) as unknown as ServerResponse & Captured
}

function makeReq(method: string, body?: unknown, url?: string): IncomingMessage {
  const text = body === undefined ? '' : JSON.stringify(body)
  const req = Readable.from(text === '' ? [] : [Buffer.from(text)]) as unknown as IncomingMessage
  req.method = method
  if (url !== undefined) req.url = url
  return req
}

function makeRoutes(initial: NavigationState = DEFAULT_STATE): NavigationRoutes & {
  saved: NavigationState[]
} {
  let state = initial
  const saved: NavigationState[] = []
  return {
    saved,
    current: () => state,
    autoEnabled: () => true,
    lineage: async () => ({ links: {}, scannedAt: 0 }),
    update: async (next) => {
      state = next
      saved.push(next)
      return next
    },
  }
}

async function invoke(
  handler: (req: IncomingMessage, res: ServerResponse) => Promise<void>,
  method: string,
  body?: unknown,
  url?: string,
): Promise<Captured> {
  const res = makeRes()
  await handler(makeReq(method, body, url), res)
  return { status: res.status, body: res.body }
}

describe('保存视图路由', () => {
  it('保存时裁剪名称并规范化筛选条件', async () => {
    const routes = makeRoutes()
    const result = await invoke(routeViews(routes), 'POST', {
      action: 'save',
      name: '  插件开发视图  ',
      filters: {
        status: 'running',
        tagId: 'dev',
        workspaceId: 'w1',
        query: ' 插件 ',
        showArchived: true,
      },
    })
    expect(result.status).toBe(200)
    const payload = JSON.parse(result.body) as { ok: boolean; value: { state: NavigationState } }
    expect(payload.ok).toBe(true)
    expect(payload.value.state.views).toHaveLength(1)
    expect(payload.value.state.views[0].name).toBe('插件开发视图')
    expect(payload.value.state.views[0].filters).toEqual({
      status: 'running',
      tagId: 'dev',
      workspaceId: 'w1',
      query: ' 插件 ',
      showArchived: true,
    })
    expect(routes.saved).toHaveLength(1)
  })

  it('名称为空时拒绝写入', async () => {
    const routes = makeRoutes()
    const result = await invoke(routeViews(routes), 'POST', { action: 'save', name: '   ' })
    expect(result.status).toBe(200)
    const payload = JSON.parse(result.body) as { ok: boolean; error: { code: string } }
    expect(payload.ok).toBe(false)
    expect(payload.error.code).toBe('bad-request')
    expect(routes.saved).toHaveLength(0)
  })

  it('删除按 id 生效', async () => {
    const routes = makeRoutes({
      ...DEFAULT_STATE,
      views: [
        {
          id: 'v1',
          name: '视图',
          filters: {
            status: 'all',
            tagId: null,
            workspaceId: null,
            query: '',
            showArchived: false,
          },
          createdAt: 1,
        },
      ],
    })
    const result = await invoke(routeViews(routes), 'POST', { action: 'delete', id: 'v1' })
    const payload = JSON.parse(result.body) as { value: { state: NavigationState } }
    expect(payload.value.state.views).toHaveLength(0)
  })

  it('非 POST 请求返回 405', async () => {
    const routes = makeRoutes()
    const result = await invoke(routeViews(routes), 'GET')
    expect(result.status).toBe(405)
  })
})

describe('谱系路由', () => {
  it('返回 host 扫描的同源关系，且只接受 GET', async () => {
    const routes = makeRoutes()
    routes.lineage = async () => ({
      links: { child: { parentId: 'root', confidence: 'high' } },
      scannedAt: 123,
    })
    const result = await invoke(routeLineage(routes), 'GET')
    const payload = JSON.parse(result.body) as {
      ok: boolean
      value: { links: Record<string, { parentId: string }>; scannedAt: number }
    }
    expect(payload.ok).toBe(true)
    expect(payload.value.links.child.parentId).toBe('root')
    expect(payload.value.scannedAt).toBe(123)

    const post = await invoke(routeLineage(routes), 'POST')
    expect(post.status).toBe(405)
  })

  it('force=1 时要求 host 绕过缓存重扫', async () => {
    const routes = makeRoutes()
    const calls: (boolean | undefined)[] = []
    routes.lineage = async (force) => {
      calls.push(force)
      return { links: {}, scannedAt: 0 }
    }
    await invoke(routeLineage(routes), 'GET', undefined, '/session-navigation/lineage?force=1')
    await invoke(routeLineage(routes), 'GET', undefined, '/session-navigation/lineage')
    expect(calls).toEqual([true, false])
  })
})

describe('自定义标签路由', () => {
  const custom = { id: 'custom-abc', label: '数据库', short: '数据库', color: '#45d9e7' }

  it('创建时生成稳定 id、裁剪名称并回带标签', async () => {
    const routes = makeRoutes()
    const result = await invoke(routeTags(routes), 'POST', {
      action: 'save',
      label: '  数据库  ',
      color: '#45d9e7',
    })
    expect(result.status).toBe(200)
    const payload = JSON.parse(result.body) as {
      ok: boolean
      value: { state: NavigationState; tag: { id: string; label: string; short: string } }
    }
    expect(payload.ok).toBe(true)
    expect(payload.value.tag.id.startsWith('custom-')).toBe(true)
    expect(payload.value.tag.label).toBe('数据库')
    expect(payload.value.tag.short).toBe('数据库')
    expect(payload.value.state.customTags).toHaveLength(1)
    expect(routes.saved).toHaveLength(1)
  })

  it('拒绝重名、非法颜色与超过上限', async () => {
    const duplicate = await invoke(
      routeTags(makeRoutes({ ...DEFAULT_STATE, customTags: [custom] })),
      'POST',
      { action: 'save', label: '数据库', color: '#4d93f8' },
    )
    expect((JSON.parse(duplicate.body) as { error: { code: string } }).error.code).toBe(
      'tag-duplicate',
    )

    const invalid = await invoke(routeTags(makeRoutes()), 'POST', {
      action: 'save',
      label: '数据库',
      color: 'red',
    })
    expect((JSON.parse(invalid.body) as { error: { code: string } }).error.code).toBe('tag-invalid')

    const full = makeRoutes({
      ...DEFAULT_STATE,
      customTags: Array.from({ length: 24 }, (_, index) => ({
        id: `custom-${index}`,
        label: `标签${index}`,
        short: `标签${index}`,
        color: '#4d93f8',
      })),
    })
    const limit = await invoke(routeTags(full), 'POST', {
      action: 'save',
      label: '再一个',
      color: '#4d93f8',
    })
    expect((JSON.parse(limit.body) as { error: { code: string } }).error.code).toBe('tag-limit')
    expect(full.saved).toHaveLength(0)
  })

  it('改名只改自定义标签，内置标签拒绝', async () => {
    const routes = makeRoutes({ ...DEFAULT_STATE, customTags: [custom] })
    const result = await invoke(routeTags(routes), 'POST', {
      action: 'save',
      id: custom.id,
      label: '迁移规划',
      color: '#22c55e',
    })
    const payload = JSON.parse(result.body) as {
      ok: boolean
      value: { state: NavigationState; tag: { label: string; short: string; color: string } }
    }
    expect(payload.ok).toBe(true)
    expect(payload.value.tag.label).toBe('迁移规划')
    expect(payload.value.tag.short).toBe('迁移规划')
    expect(payload.value.tag.color).toBe('#22c55e')
    expect(payload.value.state.customTags[0].id).toBe(custom.id)

    const builtin = await invoke(routeTags(makeRoutes()), 'POST', {
      action: 'save',
      id: 'dev',
      label: '开发改造',
    })
    expect((JSON.parse(builtin.body) as { error: { code: string } }).error.code).toBe('tag-builtin')
  })

  it('删除时清掉会话分配与保存视图里的筛选', async () => {
    const routes = makeRoutes({
      ...DEFAULT_STATE,
      customTags: [custom],
      tags: {
        session1: { tagId: custom.id, confidence: 1, source: 'manual', updatedAt: 1 },
      },
      views: [
        {
          id: 'v1',
          name: '数据库视图',
          filters: {
            status: 'all',
            tagId: custom.id,
            workspaceId: null,
            query: '',
            showArchived: false,
          },
          createdAt: 1,
        },
      ],
    })
    const result = await invoke(routeTags(routes), 'POST', {
      action: 'delete',
      id: custom.id,
    })
    const payload = JSON.parse(result.body) as { value: { state: NavigationState } }
    expect(payload.value.state.customTags).toHaveLength(0)
    expect(payload.value.state.tags.session1).toBeUndefined()
    expect(payload.value.state.views[0].filters.tagId).toBeNull()

    const builtin = await invoke(routeTags(routes), 'POST', { action: 'delete', id: 'dev' })
    expect((JSON.parse(builtin.body) as { error: { code: string } }).error.code).toBe('tag-builtin')
  })

  it('只接受 POST', async () => {
    const result = await invoke(routeTags(makeRoutes()), 'GET')
    expect(result.status).toBe(405)
  })
})
