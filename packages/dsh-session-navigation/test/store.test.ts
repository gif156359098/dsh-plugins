import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { BUILTIN_TAGS, DEFAULT_STATE } from '../src/data.js'
import { NavigationStore } from '../src/client/store.js'
import { displayTag } from '../src/client/model.js'

const KEY = 'dsh.session-navigation.state'

function memoryStorage() {
  const map = new Map<string, string>()
  return {
    map,
    storage: {
      getItem: (key: string) => map.get(key) ?? null,
      setItem: (key: string, value: string) => {
        map.set(key, value)
      },
      removeItem: (key: string) => {
        map.delete(key)
      },
      clear: () => {
        map.clear()
      },
      key: (index: number) => [...map.keys()][index] ?? null,
      get length() {
        return map.size
      },
    },
  }
}

function payload(views: unknown[]) {
  return { ok: true, value: { state: { ...DEFAULT_STATE, views }, tags: BUILTIN_TAGS } }
}

let memory: ReturnType<typeof memoryStorage>

beforeEach(() => {
  memory = memoryStorage()
  vi.stubGlobal('localStorage', memory.storage)
})

afterEach(() => {
  vi.unstubAllGlobals()
})

describe('保存视图客户端兜底', () => {
  it('host 路由失败时保存为本地视图并持久化', async () => {
    const fetchMock = vi.fn().mockRejectedValue(new Error('HTTP 405'))
    vi.stubGlobal('fetch', fetchMock)
    const store = new NavigationStore()
    const saved = await store.saveView('本地视图')
    expect(saved).toBe(true)
    const snapshot = store.getSnapshot()
    expect(snapshot.offline).toBe(false)
    expect(snapshot.state.views).toHaveLength(1)
    expect(snapshot.state.views[0].id.startsWith('local-')).toBe(true)
    const stored = JSON.parse(memory.map.get(KEY) ?? '{}')
    expect(stored.views).toHaveLength(1)
    expect(stored.views[0].name).toBe('本地视图')
  })

  it('host 成功时采用服务端视图 id，不保留本地占位', async () => {
    const serverView = {
      id: '3f7c0e7a-0000-4000-8000-000000000001',
      name: '服务端视图',
      filters: { status: 'all', tagId: null, workspaceId: null, query: '', showArchived: false },
      createdAt: 1,
    }
    const fetchMock = vi.fn().mockResolvedValue({
      ok: true,
      status: 200,
      json: async () => payload([serverView]),
    })
    vi.stubGlobal('fetch', fetchMock)
    const store = new NavigationStore()
    await store.saveView('服务端视图')
    const views = store.getSnapshot().state.views
    expect(views).toHaveLength(1)
    expect(views[0].id).toBe(serverView.id)
    expect(JSON.parse(memory.map.get(KEY) ?? '{}').views[0].id).toBe(serverView.id)
  })

  it('删除本地视图不请求 host', async () => {
    memory.storage.setItem(
      KEY,
      JSON.stringify({
        ...DEFAULT_STATE,
        views: [
          {
            id: 'local-1',
            name: '本地',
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
      }),
    )
    const fetchMock = vi.fn()
    vi.stubGlobal('fetch', fetchMock)
    const store = new NavigationStore()
    await store.deleteView('local-1')
    expect(store.getSnapshot().state.views).toHaveLength(0)
    expect(fetchMock).not.toHaveBeenCalled()
  })
})

describe('自定义标签客户端', () => {
  const tag = { id: 'custom-db', label: '数据库', short: '数据库', color: '#45d9e7' }

  it('创建后采用服务端定义并写入本地缓存', async () => {
    const state = { ...DEFAULT_STATE, customTags: [tag] }
    const fetchMock = vi.fn().mockResolvedValue({
      ok: true,
      status: 200,
      json: async () => ({
        ok: true,
        value: { state, tags: [...BUILTIN_TAGS, tag], tag },
      }),
    })
    vi.stubGlobal('fetch', fetchMock)
    const store = new NavigationStore()
    const created = await store.createTag('数据库', '#45d9e7')
    expect(created.id).toBe(tag.id)
    expect(store.getSnapshot().defs.some((def) => def.id === tag.id)).toBe(true)
    const request = JSON.parse(String(fetchMock.mock.calls[0]?.[1]?.body)) as {
      action: string
      label: string
      color: string
    }
    expect(request).toEqual({ action: 'save', label: '数据库', color: '#45d9e7' })
    expect(JSON.parse(memory.map.get(KEY) ?? '{}').customTags[0].label).toBe('数据库')
  })

  it('删除后从标签定义里移除并持久化', async () => {
    const fetchMock = vi.fn().mockResolvedValue({
      ok: true,
      status: 200,
      json: async () => ({ ok: true, value: { state: DEFAULT_STATE, tags: BUILTIN_TAGS } }),
    })
    vi.stubGlobal('fetch', fetchMock)
    expect(tag.id).toBe('custom-db')
    memory.storage.setItem(
      KEY,
      JSON.stringify({
        ...DEFAULT_STATE,
        customTags: [tag],
        tags: {
          session1: { tagId: tag.id, confidence: 1, source: 'manual', updatedAt: 1 },
        },
      }),
    )
    const store = new NavigationStore()
    await store.deleteTag(tag.id)
    expect(store.getSnapshot().defs.some((def) => def.id === tag.id)).toBe(false)
    expect(JSON.parse(memory.map.get(KEY) ?? '{}').customTags).toHaveLength(0)
    const request = JSON.parse(String(fetchMock.mock.calls[0]?.[1]?.body)) as {
      action: string
      id: string
    }
    expect(request).toEqual({ action: 'delete', id: tag.id })
  })
})

describe('旧分类理由清洗', () => {
  it('去掉兜底噪声与「命中：」前缀', () => {
    const base = {
      tagId: 'other',
      confidence: 0.24,
      source: 'auto' as const,
      updatedAt: 1,
    }
    expect(displayTag({ ...base, reason: '没有命中关键词，先归入「其他」' })).toEqual(base)
    expect(displayTag({ ...base, reason: '命中：设计、交互' })?.reason).toBe('设计、交互')
  })
})

describe('fork 谱系重拉', () => {
  function lineageResponse(links: Record<string, unknown>, scannedAt: number) {
    return {
      ok: true,
      status: 200,
      json: async () => ({ ok: true, value: { links, scannedAt } }),
    }
  }

  it('启动拉过一次之后仍可强制重扫，新分支立刻进入快照', async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(lineageResponse({}, 1))
      .mockResolvedValueOnce(
        lineageResponse({ child: { parentId: 'root', confidence: 'high' } }, 2),
      )
    vi.stubGlobal('fetch', fetchMock)
    const store = new NavigationStore()
    await store.loadLineage()
    expect(store.getSnapshot().lineage).toEqual({})
    await store.loadLineage(true)
    expect(store.getSnapshot().lineage.child?.parentId).toBe('root')
    expect(String(fetchMock.mock.calls[1]?.[0])).toBe('/session-navigation/lineage?force=1')
  })

  it('host 路由缺失时静默保持空表', async () => {
    const fetchMock = vi.fn().mockResolvedValue({
      ok: false,
      status: 404,
      json: async () => ({}),
    })
    vi.stubGlobal('fetch', fetchMock)
    const store = new NavigationStore()
    await store.loadLineage()
    await store.loadLineage(true)
    expect(store.getSnapshot().lineage).toEqual({})
    expect(fetchMock).toHaveBeenCalledTimes(2)
  })
})
