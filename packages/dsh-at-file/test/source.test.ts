import { afterEach, describe, expect, it, vi } from 'vitest'
import { createFileSource } from '../src/client/source.js'
import { FAST_REJECT_PRESET, type FastRejectConfig } from '../src/client/fast-reject.js'
import { configFromScope, stopPeriodicForTests } from '../src/client/source.js'

const SESSION_ID = 's1' as never
function sessionsWith(cwd: string | undefined) {
  return { list: { getSnapshot: () => ({ byId: { [SESSION_ID]: { cwd } } }) } }
}

describe('createFileSource', () => {
  it('has the @ trigger, file name, and order -1', () => {
    const source = createFileSource({
      sessions: sessionsWith('C:\\proj') as never,
      getConfig: () => FAST_REJECT_PRESET,
    })
    expect(source.trigger).toBe('@')
    expect(source.name).toBe('file')
    expect(source.order).toBe(-1)
  })

  it('fetches the search endpoint with encoded cwd and query', async () => {
    const fetchImpl = vi.fn(
      // eslint-disable-next-line @typescript-eslint/no-unused-vars -- mock 固定返回，参数仅供下方 mock.calls 断言（测试契约）
      async (url: string | URL | Request, init?: RequestInit) =>
        new Response(JSON.stringify({ items: [{ rel: 'src/a.ts', name: 'a.ts', kind: 'file' }] }), {
          status: 200,
        }),
    )
    const source = createFileSource({
      sessions: sessionsWith('C:\\my proj') as never,
      fetchImpl: fetchImpl as never,
      getConfig: () => FAST_REJECT_PRESET,
    })
    const result = await source.candidates(
      { sessionId: SESSION_ID },
      { query: 'a.ts', position: 'inline', drilled: false, signal: new AbortController().signal },
    )
    expect(result).toEqual([{ name: 'src/a.ts', icon: 'file' }])
    const url = String(fetchImpl.mock.calls[0][0])
    expect(url).toContain('/dsh-at-file/search?cwd=C%3A%5Cmy%20proj')
    expect(url).toContain('q=a.ts')
  })

  it('returns empty when the session has no cwd or the fetch fails', async () => {
    const noCwd = createFileSource({
      sessions: sessionsWith(undefined) as never,
      getConfig: () => FAST_REJECT_PRESET,
    })
    expect(
      await noCwd.candidates(
        { sessionId: SESSION_ID },
        { query: 'x', position: 'inline', drilled: false, signal: new AbortController().signal },
      ),
    ).toEqual([])
    const fetchImpl = vi.fn(async () => new Response('nope', { status: 500 }))
    const failing = createFileSource({
      sessions: sessionsWith('C:\\proj') as never,
      fetchImpl: fetchImpl as never,
      getConfig: () => FAST_REJECT_PRESET,
    })
    expect(
      await failing.candidates(
        { sessionId: SESSION_ID },
        { query: 'x', position: 'inline', drilled: false, signal: new AbortController().signal },
      ),
    ).toEqual([])
  })

  it('returns the atomic insert outcome from onPick', () => {
    const source = createFileSource({
      sessions: sessionsWith('C:\\proj') as never,
      getConfig: () => FAST_REJECT_PRESET,
    })
    const outcome = source.onPick({
      candidate: { name: 'src/a.ts' },
      session: { sessionId: SESSION_ID },
      position: 'inline',
      via: 'enter',
      action: 'pick',
      span: { start: 0, end: 6, draftRev: 1 },
    })
    expect(outcome).toEqual({
      insert: {
        source: 'file',
        ref: 'src/a.ts',
        label: 'src/a.ts',
        appearance: 'file',
        clipboardText: '@src/a.ts',
      },
    })
  })

  it('labels the reference with the full relative path', () => {
    const source = createFileSource({
      sessions: sessionsWith('C:\\proj') as never,
      getConfig: () => FAST_REJECT_PRESET,
    })
    const outcome = source.onPick({
      candidate: { name: 'docs/plans/2026-08-14-dsh-at-file.md' },
      session: { sessionId: SESSION_ID },
      position: 'inline',
      via: 'enter',
      action: 'pick',
      span: { start: 0, end: 3, draftRev: 1 },
    })
    expect(outcome).toEqual({
      insert: {
        source: 'file',
        ref: 'docs/plans/2026-08-14-dsh-at-file.md',
        label: 'docs/plans/2026-08-14-dsh-at-file.md',
        appearance: 'file',
        clipboardText: '@docs/plans/2026-08-14-dsh-at-file.md',
      },
    })
  })

  it('codec projects clipboard text and serializes with the @ prefix', async () => {
    const source = createFileSource({
      sessions: sessionsWith('C:\\proj') as never,
      getConfig: () => FAST_REJECT_PRESET,
    })
    expect(source.codec?.clipboardText('src/a.ts')).toBe('@src/a.ts')
    await expect(source.codec?.serialize('src/a.ts', new AbortController().signal)).resolves.toBe(
      '@src/a.ts',
    )
  })

  it('projects directory candidates with trailing slash and folder icon (show-all mode)', async () => {
    const fetchImpl = vi.fn(
      async () =>
        new Response(
          JSON.stringify({
            items: [
              { rel: 'src', name: 'src', kind: 'dir' },
              { rel: 'README.md', name: 'README.md', kind: 'file' },
            ],
          }),
          { status: 200 },
        ),
    )
    const source = createFileSource({
      sessions: sessionsWith('C:\\proj') as never,
      fetchImpl: fetchImpl as never,
      getConfig: () => ({ ...FAST_REJECT_PRESET, emptyQuery: 'show-all' }),
    })
    const result = await source.candidates(
      { sessionId: SESSION_ID },
      { query: '', position: 'inline', drilled: false, signal: new AbortController().signal },
    )
    expect(result).toEqual([
      { name: 'src/', icon: 'folder' },
      { name: 'README.md', icon: 'file' },
    ])
  })

  it('empty query with require-input (default) returns [] without fetching', async () => {
    const fetchImpl = vi.fn(
      async () =>
        new Response(JSON.stringify({ items: [{ rel: 'src/a.ts', name: 'a.ts', kind: 'file' }] }), {
          status: 200,
        }),
    )
    const source = createFileSource({
      sessions: sessionsWith('C:\\proj') as never,
      fetchImpl: fetchImpl as never,
      getConfig: () => FAST_REJECT_PRESET,
    })
    const result = await source.candidates(
      { sessionId: SESSION_ID },
      { query: '', position: 'inline', drilled: false, signal: new AbortController().signal },
    )
    expect(result).toEqual([])
    expect(fetchImpl).not.toHaveBeenCalled()
  })

  it('returns text+continue for a multi-segment directory pick', () => {
    const source = createFileSource({
      sessions: sessionsWith('C:\\proj') as never,
      getConfig: () => FAST_REJECT_PRESET,
    })
    const outcome = source.onPick({
      candidate: { name: 'docs/plans/' },
      session: { sessionId: SESSION_ID },
      position: 'inline',
      via: 'enter',
      action: 'pick',
      span: { start: 0, end: 3, draftRev: 1 },
    })
    expect(outcome).toEqual({ text: '@docs/plans/', continue: true })
  })

  it('returns text+continue for a single-segment directory pick', () => {
    const source = createFileSource({
      sessions: sessionsWith('C:\\proj') as never,
      getConfig: () => FAST_REJECT_PRESET,
    })
    const outcome = source.onPick({
      candidate: { name: 'src/' },
      session: { sessionId: SESSION_ID },
      position: 'inline',
      via: 'enter',
      action: 'pick',
      span: { start: 0, end: 3, draftRev: 1 },
    })
    expect(outcome).toEqual({ text: '@src/', continue: true })
  })
})

describe('createFileSource fast reject layers', () => {
  afterEach(() => {
    stopPeriodicForTests()
  })

  function sourceWith(
    fetchImpl: (url: string | URL | Request, init?: RequestInit) => Promise<Response>,
    getConfig: () => FastRejectConfig = () => FAST_REJECT_PRESET,
  ) {
    return createFileSource({
      sessions: sessionsWith('C:\\proj') as never,
      fetchImpl: fetchImpl as never,
      getConfig,
    })
  }

  it('layer 0: rejects CJK prose without fetching', async () => {
    const fetchImpl = vi.fn(async () => new Response('{}', { status: 200 }))
    const source = sourceWith(fetchImpl)
    const result = await source.candidates(
      { sessionId: SESSION_ID },
      {
        query: '最新版本更新了哪些内容啊这次',
        position: 'leading',
        drilled: false,
        signal: new AbortController().signal,
      },
    )
    expect(result).toEqual([])
    expect(fetchImpl).not.toHaveBeenCalled()
  })

  it('layer 0: rejects invalid path chars without fetching', async () => {
    const fetchImpl = vi.fn(async () => new Response('{}', { status: 200 }))
    const source = sourceWith(fetchImpl)
    expect(
      await source.candidates(
        { sessionId: SESSION_ID },
        { query: 'a|b', position: 'inline', drilled: false, signal: new AbortController().signal },
      ),
    ).toEqual([])
    expect(fetchImpl).not.toHaveBeenCalled()
  })

  it('layer 1: ready index with no match returns [] without fetching', async () => {
    const fetchImpl = vi.fn(
      async () =>
        new Response(JSON.stringify({ items: [{ rel: 'src/a.ts', name: 'a.ts', kind: 'file' }] }), {
          status: 200,
        }),
    )
    const source = sourceWith(fetchImpl)
    // 先走一次搜索使索引就绪（merge 在 candidates resolve 前同步完成）
    await source.candidates(
      { sessionId: SESSION_ID },
      { query: 'src', position: 'inline', drilled: false, signal: new AbortController().signal },
    )
    fetchImpl.mockClear()
    const miss = await source.candidates(
      { sessionId: SESSION_ID },
      {
        query: 'opencode-ai/cli',
        position: 'inline',
        drilled: false,
        signal: new AbortController().signal,
      },
    )
    expect(miss).toEqual([])
    expect(fetchImpl).not.toHaveBeenCalled()
    const hit = await source.candidates(
      { sessionId: SESSION_ID },
      { query: 'src', position: 'inline', drilled: false, signal: new AbortController().signal },
    )
    expect(hit).toEqual([{ name: 'src/a.ts', icon: 'file' }])
    expect(fetchImpl).toHaveBeenCalledTimes(1)
  })

  it('warm fires an index=1 refresh', async () => {
    const fetchImpl = vi.fn(async (url: string | URL | Request) => {
      if (String(url).includes('index=1'))
        return new Response(JSON.stringify({ entries: [{ rel: 'src/a.ts', name: 'a.ts' }] }), {
          status: 200,
        })
      return new Response(JSON.stringify({ items: [] }), { status: 200 })
    })
    const source = sourceWith(fetchImpl)
    source.warm?.({ sessionId: SESSION_ID })
    await vi.waitFor(() => {
      expect(fetchImpl).toHaveBeenCalledTimes(1)
    })
    expect(String(fetchImpl.mock.calls[0][0])).toContain('index=1')
  })

  it('layer 1 skipped while index not ready (behaves as before)', async () => {
    const fetchImpl = vi.fn(
      async () =>
        new Response(JSON.stringify({ items: [{ rel: 'src/a.ts', name: 'a.ts', kind: 'file' }] }), {
          status: 200,
        }),
    )
    const source = sourceWith(fetchImpl)
    const result = await source.candidates(
      { sessionId: SESSION_ID },
      {
        query: 'opencode-ai/cli',
        position: 'inline',
        drilled: false,
        signal: new AbortController().signal,
      },
    )
    expect(result).toEqual([{ name: 'src/a.ts', icon: 'file' }])
    expect(fetchImpl).toHaveBeenCalledTimes(1)
  })

  it('merge and prune maintain the index from search responses', async () => {
    let items = [{ rel: 'docs/plan.md', name: 'plan.md', kind: 'file' as const }]
    const fetchImpl = vi.fn(async () => new Response(JSON.stringify({ items }), { status: 200 }))
    const source = sourceWith(fetchImpl)
    // 第一次搜索（无索引）→ 返回项并合并进索引
    await source.candidates(
      { sessionId: SESSION_ID },
      { query: 'plan', position: 'inline', drilled: false, signal: new AbortController().signal },
    )
    fetchImpl.mockClear()
    // 索引已含 plan.md：'docs' 命中索引 → 走第 2 层搜索（有匹配则正常展示）
    await source.candidates(
      { sessionId: SESSION_ID },
      { query: 'docs', position: 'inline', drilled: false, signal: new AbortController().signal },
    )
    expect(fetchImpl).toHaveBeenCalledTimes(1)
    fetchImpl.mockClear()
    // 空结果搜索 → 修剪索引
    items = []
    await source.candidates(
      { sessionId: SESSION_ID },
      { query: 'plan', position: 'inline', drilled: false, signal: new AbortController().signal },
    )
    fetchImpl.mockClear()
    // 修剪后 'docs' 不再命中索引 → layer 1 直接返回 []
    const after = await source.candidates(
      { sessionId: SESSION_ID },
      { query: 'docs', position: 'inline', drilled: false, signal: new AbortController().signal },
    )
    expect(after).toEqual([])
    expect(fetchImpl).not.toHaveBeenCalled()
  })

  it('configFromScope falls back to preset', () => {
    expect(configFromScope({ getSnapshot: () => ({ value: undefined }) })).toEqual(
      FAST_REJECT_PRESET,
    )
    expect(
      configFromScope({
        getSnapshot: () => ({ value: { fastReject: { cjkProse: { minLength: 20 } } } }),
      }),
    ).toEqual({
      ...FAST_REJECT_PRESET,
      cjkProse: { ...FAST_REJECT_PRESET.cjkProse, minLength: 20 },
    })
    expect(
      configFromScope({
        getSnapshot: () => ({ value: { fastReject: { emptyQuery: 'show-all' } } }),
      }),
    ).toEqual({ ...FAST_REJECT_PRESET, emptyQuery: 'show-all' })
    expect(
      configFromScope({
        getSnapshot: () => ({
          value: { fastReject: { segmentFastMiss: { enabled: false } } },
        }),
      }),
    ).toEqual({ ...FAST_REJECT_PRESET, segmentFastMiss: { enabled: false } })
  })

  it('indexFastMiss disabled skips layer 1 (segmentFastMiss also off)', async () => {
    const fetchImpl = vi.fn(
      async () =>
        new Response(JSON.stringify({ items: [{ rel: 'src/a.ts', name: 'a.ts', kind: 'file' }] }), {
          status: 200,
        }),
    )
    const getConfig = () => ({
      ...FAST_REJECT_PRESET,
      indexFastMiss: { enabled: false },
      segmentFastMiss: { enabled: false },
    })
    const source = sourceWith(fetchImpl, getConfig)
    // 先走一次搜索使索引就绪
    await source.candidates(
      { sessionId: SESSION_ID },
      { query: 'src', position: 'inline', drilled: false, signal: new AbortController().signal },
    )
    fetchImpl.mockClear()
    const result = await source.candidates(
      { sessionId: SESSION_ID },
      {
        query: 'opencode-ai/cli',
        position: 'inline',
        drilled: false,
        signal: new AbortController().signal,
      },
    )
    expect(result).toEqual([{ name: 'src/a.ts', icon: 'file' }])
    expect(fetchImpl).toHaveBeenCalledTimes(1)
  })

  it('layer 1.5: segment fast miss rejects non-workspace first segments without fetching', async () => {
    // 索引条目含 'xpkg/foo.ts'：query 'pkg/foo' 命中全串子串（hasMatch true，
    // 旧 indexFastMiss 会放行），但 'pkg' 不是路径前缀 → R3 拦截。
    const fetchImpl = vi.fn(async (url: string | URL | Request) => {
      if (String(url).includes('index=1'))
        return new Response(
          JSON.stringify({
            entries: [
              { rel: 'docs/plan.md', name: 'plan.md' },
              { rel: 'xpkg/foo.ts', name: 'foo.ts' },
            ],
          }),
          { status: 200 },
        )
      return new Response(
        JSON.stringify({ items: [{ rel: 'docs/plan.md', name: 'plan.md', kind: 'file' }] }),
        { status: 200 },
      )
    })
    const source = sourceWith(fetchImpl)
    source.warm?.({ sessionId: SESSION_ID })
    await vi.waitFor(() => {
      expect(fetchImpl).toHaveBeenCalledTimes(1)
    })
    // refresh 是 fire-and-forget：等其异步 replace 落定（索引 ready）再断言
    await new Promise((resolve) => setTimeout(resolve, 0))
    fetchImpl.mockClear()

    // scope/pkg（@scope/pkg 包名）：scope 不在工作区 → 零帧关闭
    const scoped = await source.candidates(
      { sessionId: SESSION_ID },
      {
        query: 'scope/pkg',
        position: 'inline',
        drilled: false,
        signal: new AbortController().signal,
      },
    )
    expect(scoped).toEqual([])
    expect(fetchImpl).not.toHaveBeenCalled()

    // pkg/foo：hasMatch 子串命中但非真实路径前缀 → R3 拦截（indexFastMiss 漏网的补位）
    const substring = await source.candidates(
      { sessionId: SESSION_ID },
      {
        query: 'pkg/foo',
        position: 'inline',
        drilled: false,
        signal: new AbortController().signal,
      },
    )
    expect(substring).toEqual([])
    expect(fetchImpl).not.toHaveBeenCalled()

    // /components（@/components 别名）：首段为空 → 恒拒绝
    const alias = await source.candidates(
      { sessionId: SESSION_ID },
      {
        query: '/components',
        position: 'inline',
        drilled: false,
        signal: new AbortController().signal,
      },
    )
    expect(alias).toEqual([])
    expect(fetchImpl).not.toHaveBeenCalled()

    // docs/plan.md（完整存在于索引）：R3 不误杀真实路径 → 走第 2 层搜索
    const real = await source.candidates(
      { sessionId: SESSION_ID },
      {
        query: 'docs/plan.md',
        position: 'inline',
        drilled: false,
        signal: new AbortController().signal,
      },
    )
    expect(real).toEqual([{ name: 'docs/plan.md', icon: 'file' }])
    expect(fetchImpl).toHaveBeenCalledTimes(1)

    // docs/guide：首段合法（R3 放行）但完整路径不存在 → indexFastMiss 兜底拦截
    fetchImpl.mockClear()
    const missing = await source.candidates(
      { sessionId: SESSION_ID },
      {
        query: 'docs/guide',
        position: 'inline',
        drilled: false,
        signal: new AbortController().signal,
      },
    )
    expect(missing).toEqual([])
    expect(fetchImpl).not.toHaveBeenCalled()
  })

  it('layer 1.5: segmentFastMiss disabled skips R3 and searches', async () => {
    const fetchImpl = vi.fn(async (url: string | URL | Request) => {
      if (String(url).includes('index=1'))
        return new Response(JSON.stringify({ entries: [{ rel: 'xpkg/foo.ts', name: 'foo.ts' }] }), {
          status: 200,
        })
      return new Response(
        JSON.stringify({ items: [{ rel: 'xpkg/foo.ts', name: 'foo.ts', kind: 'file' }] }),
        { status: 200 },
      )
    })
    const getConfig = () => ({ ...FAST_REJECT_PRESET, segmentFastMiss: { enabled: false } })
    const source = sourceWith(fetchImpl, getConfig)
    source.warm?.({ sessionId: SESSION_ID })
    await vi.waitFor(() => {
      expect(fetchImpl).toHaveBeenCalledTimes(1)
    })
    // refresh 是 fire-and-forget：等其异步 replace 落定（索引 ready）再断言
    await new Promise((resolve) => setTimeout(resolve, 0))
    fetchImpl.mockClear()
    // 'pkg/foo'：hasMatch 子串命中（indexFastMiss 放行）；R3 关闭 → 走第 2 层搜索
    const result = await source.candidates(
      { sessionId: SESSION_ID },
      {
        query: 'pkg/foo',
        position: 'inline',
        drilled: false,
        signal: new AbortController().signal,
      },
    )
    expect(result).toEqual([{ name: 'xpkg/foo.ts', icon: 'file' }])
    expect(fetchImpl).toHaveBeenCalledTimes(1)
  })
})
