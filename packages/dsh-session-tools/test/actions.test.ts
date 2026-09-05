import { describe, it, expect, vi } from 'vitest'
import { selectArchivable, createActions } from '../src/client/actions.js'

describe('selectArchivable', () => {
  const workspace = {
    workspaceId: 'ws-1',
    title: 'A',
    path: 'C:/a',
    createdAt: '2026-09-05',
    sessionIds: ['s1', 's2', 's3', 's4', 's5'],
  }
  const summary = (id: string, extra: Record<string, unknown> = {}) => ({
    id,
    displayTitle: id,
    running: false,
    blank: false,
    updatedAt: 1,
    ...extra,
  })
  const byId = {
    s1: summary('s1'),
    s2: summary('s2', { running: true }),
    s3: summary('s3', { blank: true }),
    s4: summary('s4', { origin: 'subagent' }),
    s5: summary('s5'),
  }

  it('过滤 blank/运行中/子代理/已归档', () => {
    const result = selectArchivable(workspace as never, { byId } as never, ['s4'])
    expect(result.targets.sort()).toEqual(['s1', 's5'])
    expect(result.running).toEqual(['s2'])
  })
})

describe('createActions', () => {
  function makeDeps() {
    const renameMock = vi.fn(async () => ({ ok: true, value: { title: 'x', seq: 1 } }))
    const archiveMock = vi.fn(async () => {})
    return {
      api: { aiRename: vi.fn(async () => '新标题') },
      // 官方 binding 懒创建面：未列出的会话返回 undefined（'nope' 用例依赖此语义）
      binding: (id: string) => (id === 's1' ? { session: { rename: renameMock } } : undefined),
      workspaces: {
        archiveSession: archiveMock,
        list: {
          getSnapshot: () => ({
            items: [{ workspaceId: 'ws-1', title: 'A', sessionIds: ['s1'] }],
            archivedSessionIds: [] as string[],
          }),
        },
      },
      sessions: {
        list: {
          getSnapshot: () => ({
            byId: {
              s1: { id: 's1', displayTitle: 's1', running: false, blank: false, updatedAt: 1 },
            },
          }),
        },
      },
      renameMock,
      archiveMock,
    }
  }

  it('aiRename：生成标题后调官方 session.rename（binding 懒创建面）', async () => {
    const deps = makeDeps()
    await createActions(deps as never).aiRename('s1')
    expect(deps.api.aiRename).toHaveBeenCalledWith('s1')
    expect(deps.renameMock).toHaveBeenCalledWith('新标题')
  })

  it('aiRename：binding 缺失抛错', async () => {
    const deps = makeDeps() as never
    await expect(createActions(deps).aiRename('nope')).rejects.toThrow()
  })

  it('clearWorkspace：逐个归档并按跳过原因汇总', async () => {
    const deps = makeDeps()
    const out = await createActions(deps as never).clearWorkspace('ws-1')
    expect(deps.archiveMock).toHaveBeenCalledTimes(1)
    expect(deps.archiveMock).toHaveBeenCalledWith('s1')
    expect(out).toEqual({ archived: 1, skipped: [] })
  })
})
