import { describe, it, expect, vi } from 'vitest'
import { selectArchivable, createActions } from '../src/client/actions.js'

describe('selectArchivable', () => {
  const workspace = {
    workspaceId: 'ws-1',
    title: 'A',
    path: 'C:/a',
    createdAt: '2026-09-05',
    sessionIds: ['s1', 's2', 's3', 's4', 's5', 's6'],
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
    // s4 仅命中 origin 维度：不列入 archivedSessionIds
    s4: summary('s4', { origin: 'subagent' }),
    s5: summary('s5'),
    // s6 是普通会话、仅命中 archived 维度：删除 archived.has(id) 守卫会使本用例失败
    s6: summary('s6'),
  }

  it('过滤 blank/运行中/子代理/已归档', () => {
    const result = selectArchivable(workspace as never, { byId } as never, ['s6'])
    expect(result.targets.sort()).toEqual(['s1', 's5'])
    expect(result.running).toEqual(['s2'])
  })
})

describe('createActions', () => {
  function makeDeps(
    opts: {
      sessionIds?: string[]
      renameResult?: unknown
      archiveImpl?: (id: string) => Promise<void>
    } = {},
  ) {
    const sessionIds = opts.sessionIds ?? ['s1']
    const renameMock = vi.fn(
      async () => opts.renameResult ?? { ok: true, value: { title: 'x', seq: 1 } },
    )
    const archiveMock = vi.fn(opts.archiveImpl ?? (async () => {}))
    return {
      api: { aiRename: vi.fn(async () => '新标题') },
      // 官方 binding 懒创建面：未列出的会话返回 undefined（'nope' 用例依赖此语义）
      binding: (id: string) =>
        sessionIds.includes(id) ? { session: { rename: renameMock } } : undefined,
      workspaces: {
        archiveSession: archiveMock,
        list: {
          getSnapshot: () => ({
            items: [{ workspaceId: 'ws-1', title: 'A', sessionIds }],
            archivedSessionIds: [] as string[],
          }),
        },
      },
      sessions: {
        list: {
          getSnapshot: () => ({
            byId: Object.fromEntries(
              sessionIds.map((id) => [
                id,
                { id, displayTitle: id, running: false, blank: false, updatedAt: 1 },
              ]),
            ),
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

  it('aiRename：官方 rename 返回 ok!==true 时抛错并透出 error.message', async () => {
    const deps = makeDeps({ renameResult: { ok: false, error: { message: 'x' } } })
    await expect(createActions(deps as never).aiRename('s1')).rejects.toThrow('x')
  })

  it('clearWorkspace：单条归档失败记录 skipped 并继续归档其余', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    try {
      const deps = makeDeps({
        sessionIds: ['s1', 's5'],
        archiveImpl: async (id) => {
          if (id === 's1') throw new Error('boom')
        },
      })
      const out = await createActions(deps as never).clearWorkspace('ws-1')
      expect(deps.archiveMock).toHaveBeenCalledTimes(2)
      expect(deps.archiveMock).toHaveBeenCalledWith('s1')
      expect(deps.archiveMock).toHaveBeenCalledWith('s5')
      expect(out).toEqual({ archived: 1, skipped: ['s1'] })
      expect(warn).toHaveBeenCalledTimes(1)
      expect(warn).toHaveBeenCalledWith(expect.stringContaining('s1'))
    } finally {
      warn.mockRestore()
    }
  })
})
