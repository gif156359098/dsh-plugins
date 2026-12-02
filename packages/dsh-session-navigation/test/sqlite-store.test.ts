import { access, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import type { NavigationState } from '../src/data.js'
import { openStateStore, type StateStore } from '../src/sqlite-store.js'

const manual = (tagId: string): NavigationState['tags'][string] => ({
  tagId,
  confidence: 1,
  source: 'manual',
  updatedAt: 1_700_000_000_000,
})

let directory = ''
let store: StateStore | undefined

beforeEach(async () => {
  directory = await mkdtemp(join(tmpdir(), 'dsh-session-navigation-'))
})

afterEach(async () => {
  store?.close()
  store = undefined
  await rm(directory, { recursive: true, force: true })
})

describe('插件私有 SQLite 状态库', () => {
  it('首次打开导入旧 state.json，并把旧文件改名保留', async () => {
    const legacy: NavigationState = {
      version: 1,
      tags: { 'session-1': manual('dev') },
      customTags: [{ id: 'mine', label: '我的', short: '我的', color: '#123456' }],
      views: [
        {
          id: 'view-1',
          name: '开发中的会话',
          filters: {
            status: 'running',
            tagId: 'dev',
            workspaceId: null,
            query: '',
            showArchived: false,
          },
          createdAt: 1,
        },
      ],
    }
    await writeFile(join(directory, 'state.json'), JSON.stringify(legacy), 'utf8')
    store = await openStateStore(directory)
    expect(store.backend).toBe('sqlite')
    const loaded = await store.load()
    expect(loaded.tags['session-1']?.tagId).toBe('dev')
    expect(loaded.customTags[0]?.label).toBe('我的')
    expect(loaded.views[0]?.name).toBe('开发中的会话')
    await expect(access(join(directory, 'state.json'))).rejects.toThrow()
    await expect(access(join(directory, 'state.json.migrated'))).resolves.toBeUndefined()
  })

  it('增删标签和视图后重开仍然一致', async () => {
    store = await openStateStore(directory)
    const initial = await store.load()
    const next: NavigationState = {
      ...initial,
      tags: { ...initial.tags, 'session-2': manual('research') },
      views: [
        {
          id: 'view-2',
          name: '调研',
          filters: {
            status: 'all',
            tagId: 'research',
            workspaceId: null,
            query: '插件',
            showArchived: true,
          },
          createdAt: 2,
        },
      ],
    }
    await store.save(next)
    store.close()
    store = undefined
    store = await openStateStore(directory)
    const reopened = await store.load()
    expect(reopened.tags['session-2']?.tagId).toBe('research')
    expect(reopened.views[0]?.filters).toEqual(next.views[0]?.filters)
    await store.save({
      ...reopened,
      tags: {},
      views: [],
    })
    store.close()
    store = undefined
    store = await openStateStore(directory)
    const cleared = await store.load()
    expect(cleared.tags).toEqual({})
    expect(cleared.views).toEqual([])
  })
})
