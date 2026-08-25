import { describe, expect, it, vi } from 'vitest'
import { createSearchHandler, type SearchDeps } from '../src/handler.js'

function fakeRes() {
  let status = 200
  let body = ''
  return {
    writeHead: (s: number) => {
      status = s
    },
    end: (b?: string) => {
      body = b ?? ''
    },
    result: () => ({ status, body }),
  }
}

function depsWith(
  overrides: Partial<SearchDeps> = {},
): SearchDeps & { calls: { root: string; query: string; options: unknown }[] } {
  const calls: { root: string; query: string; options: unknown }[] = []
  return {
    getConfig: () => ({ enabled: true, includeDirs: true, exclude: ['node_modules'] }),
    search: async (root, query, options) => {
      calls.push({ root, query, options })
      return [{ rel: 'a.ts', name: 'a.ts', kind: 'file' }]
    },
    calls,
    ...overrides,
  }
}

describe('createSearchHandler', () => {
  it('rejects non-GET methods with 405', async () => {
    const deps = depsWith()
    const res = fakeRes()
    await createSearchHandler(deps)({ method: 'POST', url: '/dsh-at-file/search' }, res)
    expect(res.result().status).toBe(405)
  })

  it('rejects missing or relative cwd with 400', async () => {
    const deps = depsWith()
    const res1 = fakeRes()
    await createSearchHandler(deps)({ method: 'GET', url: '/dsh-at-file/search' }, res1)
    expect(res1.result().status).toBe(400)
    const res2 = fakeRes()
    await createSearchHandler(deps)(
      { method: 'GET', url: '/dsh-at-file/search?cwd=relative/path' },
      res2,
    )
    expect(res2.result().status).toBe(400)
  })

  it('returns files and forwards query/limit when enabled', async () => {
    const deps = depsWith()
    const res = fakeRes()
    await createSearchHandler(deps)(
      { method: 'GET', url: '/dsh-at-file/search?cwd=C%3A%5Cproj&q=index&limit=7' },
      res,
    )
    const { status, body } = res.result()
    expect(status).toBe(200)
    expect(JSON.parse(body)).toEqual({ items: [{ rel: 'a.ts', name: 'a.ts', kind: 'file' }] })
    expect(deps.calls).toHaveLength(1)
    expect(deps.calls[0].root).toBe('C:\\proj')
    expect(deps.calls[0].query).toBe('index')
    expect(deps.calls[0].options).toEqual({
      exclude: ['node_modules'],
      includeDirs: true,
      maxResults: 7,
    })
  })

  it('clamps limit to 100 and defaults to 50', async () => {
    const deps = depsWith()
    const res = fakeRes()
    await createSearchHandler(deps)(
      { method: 'GET', url: '/dsh-at-file/search?cwd=C%3A%5Cproj&limit=9999' },
      res,
    )
    expect(deps.calls[0].options).toEqual({
      exclude: ['node_modules'],
      includeDirs: true,
      maxResults: 100,
    })
    const res2 = fakeRes()
    await createSearchHandler(deps)(
      { method: 'GET', url: '/dsh-at-file/search?cwd=C%3A%5Cproj&limit=abc' },
      res2,
    )
    expect(deps.calls[1].options).toEqual({
      exclude: ['node_modules'],
      includeDirs: true,
      maxResults: 50,
    })
  })

  it('returns empty files when disabled', async () => {
    const deps = depsWith({ getConfig: () => ({ enabled: false, includeDirs: true, exclude: [] }) })
    const res = fakeRes()
    await createSearchHandler(deps)(
      { method: 'GET', url: '/dsh-at-file/search?cwd=C%3A%5Cproj' },
      res,
    )
    expect(res.result().status).toBe(200)
    expect(JSON.parse(res.result().body)).toEqual({ items: [] })
    expect(deps.calls).toHaveLength(0)
  })

  it('reads config per request so runtime changes take effect immediately', async () => {
    let enabled = true
    const deps = depsWith({
      getConfig: () => ({ enabled, includeDirs: true, exclude: ['node_modules'] }),
    })
    const handler = createSearchHandler(deps)
    const res1 = fakeRes()
    await handler({ method: 'GET', url: '/dsh-at-file/search?cwd=C%3A%5Cproj' }, res1)
    expect(res1.result().status).toBe(200)
    expect(JSON.parse(res1.result().body)).toEqual({
      items: [{ rel: 'a.ts', name: 'a.ts', kind: 'file' }],
    })
    expect(deps.calls).toHaveLength(1)
    enabled = false
    const res2 = fakeRes()
    await handler({ method: 'GET', url: '/dsh-at-file/search?cwd=C%3A%5Cproj' }, res2)
    expect(res2.result().status).toBe(200)
    expect(JSON.parse(res2.result().body)).toEqual({ items: [] })
    expect(deps.calls).toHaveLength(1)
  })

  it('returns 500 when search throws', async () => {
    const deps = depsWith({
      search: async () => {
        throw new Error('boom')
      },
    })
    const res = fakeRes()
    await createSearchHandler(deps)(
      { method: 'GET', url: '/dsh-at-file/search?cwd=C%3A%5Cproj' },
      res,
    )
    expect(res.result().status).toBe(500)
  })

  it('forwards includeDirs from config', async () => {
    const deps = depsWith({ getConfig: () => ({ enabled: true, includeDirs: false, exclude: [] }) })
    const res = fakeRes()
    await createSearchHandler(deps)(
      { method: 'GET', url: '/dsh-at-file/search?cwd=C%3A%5Cproj' },
      res,
    )
    expect(deps.calls[0].options).toEqual({ exclude: [], includeDirs: false, maxResults: 50 })
  })

  describe('search route index=1 mode', () => {
    it('returns all entries with truncated flag when index=1', async () => {
      const entries = [
        { rel: 'src/a.ts', name: 'a.ts', kind: 'file' as const },
        { rel: 'src', name: 'src', kind: 'dir' as const },
      ]
      const search = vi.fn(async () => entries)
      const deps = depsWith({ search })
      const res = fakeRes()
      await createSearchHandler(deps)(
        { method: 'GET', url: '/dsh-at-file/search?cwd=C%3A%5Cproj&index=1' },
        res,
      )
      expect(res.result().status).toBe(200)
      expect(JSON.parse(res.result().body)).toEqual({ entries, truncated: false })
      expect(search).toHaveBeenCalledTimes(1)
      expect(search).toHaveBeenCalledWith('C:\\proj', '', {
        exclude: ['node_modules'],
        includeDirs: true,
        maxResults: 50000,
        maxEntries: 200000,
      })
    })

    it('marks truncated at the cap', async () => {
      const many = Array.from({ length: 50000 }, (_, i) => ({
        rel: 'f' + i,
        name: 'f' + i,
        kind: 'file' as const,
      }))
      const deps = depsWith({ search: async () => many })
      const res = fakeRes()
      await createSearchHandler(deps)(
        { method: 'GET', url: '/dsh-at-file/search?cwd=C%3A%5Cproj&index=1' },
        res,
      )
      expect(JSON.parse(res.result().body).truncated).toBe(true)
    })

    it('returns empty entries when disabled', async () => {
      const deps = depsWith({
        getConfig: () => ({ enabled: false, includeDirs: true, exclude: [] }),
      })
      const res = fakeRes()
      await createSearchHandler(deps)(
        { method: 'GET', url: '/dsh-at-file/search?cwd=C%3A%5Cproj&index=1' },
        res,
      )
      expect(JSON.parse(res.result().body)).toEqual({ entries: [], truncated: false })
      expect(deps.calls).toHaveLength(0)
    })

    it('still rejects a missing or relative cwd in index mode', async () => {
      const deps = depsWith()
      const res = fakeRes()
      await createSearchHandler(deps)(
        { method: 'GET', url: '/dsh-at-file/search?cwd=relative&index=1' },
        res,
      )
      expect(res.result().status).toBe(400)
      expect(deps.calls).toHaveLength(0)
    })
  })
})
