import { describe, it, expect, vi } from 'vitest'
import { createActions } from '../src/client/actions.js'

describe('createActions', () => {
  function makeDeps(opts: { sessionIds?: string[]; renameResult?: unknown } = {}) {
    const sessionIds = opts.sessionIds ?? ['s1']
    const renameMock = vi.fn(
      async () => opts.renameResult ?? { ok: true, value: { title: 'x', seq: 1 } },
    )
    return {
      api: { aiRename: vi.fn(async () => '新标题') },
      // 官方 binding 懒创建面：未列出的会话返回 undefined（'nope' 用例依赖此语义）
      binding: (id: string) =>
        sessionIds.includes(id) ? { session: { rename: renameMock } } : undefined,
      renameMock,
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

  it('aiRename：官方 rename 返回 ok!==true 时抛错并透出 error.message', async () => {
    const deps = makeDeps({ renameResult: { ok: false, error: { message: 'x' } } })
    await expect(createActions(deps as never).aiRename('s1')).rejects.toThrow('x')
  })
})
