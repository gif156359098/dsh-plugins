import { describe, expect, it } from 'vitest'
import { createGistStore } from '../src/gist-store.js'
import type { GistFetch } from '../src/gist-store.js'

function jsonFetch(
  handler: (
    url: string,
    init: { method: string; body?: string },
  ) => { status: number; body: unknown },
): GistFetch {
  return async (url, init) => {
    const r = handler(url, { method: init.method, body: init.body })
    return { status: r.status, text: async () => JSON.stringify(r.body) }
  }
}
const API = 'https://api.github.com'
const token = () => ({ accessToken: 'tok' })

describe('createGistStore', () => {
  it('ensureGist：已有标记 gist → 复用', async () => {
    const store = createGistStore({
      getToken: token,
      fetchImpl: jsonFetch((url) => {
        if (url === `${API}/gists?per_page=100`) {
          return { status: 200, body: [{ id: 'g1', description: 'DSH Settings Sync Backup' }] }
        }
        throw new Error(`unexpected ${url}`)
      }),
    })
    expect(await store.ensureGist()).toEqual({ gistId: 'g1', created: false })
  })
  it('ensureGist：无标记 gist → 创建（public: false）', async () => {
    const store = createGistStore({
      getToken: token,
      fetchImpl: jsonFetch((url, init) => {
        if (url === `${API}/gists?per_page=100`)
          return { status: 200, body: [{ id: 'other', description: 'x' }] }
        if (url === `${API}/gists`) {
          const body = JSON.parse(init.body ?? '{}') as {
            public: boolean
            description: string
            files: Record<string, unknown>
          }
          expect(body.public).toBe(false)
          expect(body.description).toBe('DSH Settings Sync Backup')
          return { status: 201, body: { id: 'g2' } }
        }
        throw new Error(`unexpected ${url}`)
      }),
    })
    expect(await store.ensureGist()).toEqual({ gistId: 'g2', created: true })
  })
  it('push：PATCH 全量文件（含删除 null）并返回 updatedAt', async () => {
    const store = createGistStore({
      getToken: token,
      fetchImpl: jsonFetch((url, init) => {
        expect(url).toBe(`${API}/gists/g1`)
        expect(init.method).toBe('PATCH')
        const body = JSON.parse(init.body ?? '{}') as {
          files: Record<string, { content?: string } | null>
        }
        expect(body.files['a.yaml']).toEqual({ content: 'hi' })
        expect(body.files['gone.yaml']).toBeNull()
        return { status: 200, body: { updated_at: '2026-08-22T00:00:00Z' } }
      }),
    })
    expect(await store.push('g1', { 'a.yaml': 'hi' }, ['gone.yaml'])).toEqual({
      updatedAt: '2026-08-22T00:00:00Z',
    })
  })
  it('pull：读取文件内容与 updatedAt', async () => {
    const store = createGistStore({
      getToken: token,
      fetchImpl: jsonFetch((url) => {
        if (url === `${API}/gists/g1`) {
          return {
            status: 200,
            body: {
              updated_at: 't1',
              files: { 'a.yaml': { content: 'hi' }, 'b.yaml': { content: 'yo' } },
            },
          }
        }
        throw new Error(`unexpected ${url}`)
      }),
    })
    expect(await store.pull('g1')).toEqual({
      files: { 'a.yaml': 'hi', 'b.yaml': 'yo' },
      updatedAt: 't1',
    })
  })
  it('listHistory / fetchVersion', async () => {
    const store = createGistStore({
      getToken: token,
      fetchImpl: jsonFetch((url) => {
        if (url === `${API}/gists/g1/commits`) {
          return {
            status: 200,
            body: [
              { version: 'v3', committed_at: 't3' },
              { version: 'v2', committed_at: 't2' },
            ],
          }
        }
        if (url === `${API}/gists/g1/v2`) {
          return { status: 200, body: { files: { 'a.yaml': { content: 'old' } } } }
        }
        throw new Error(`unexpected ${url}`)
      }),
    })
    expect(await store.listHistory('g1')).toEqual([
      { version: 'v3', committedAt: 't3' },
      { version: 'v2', committedAt: 't2' },
    ])
    expect(await store.fetchVersion('g1', 'v2')).toEqual({ 'a.yaml': 'old' })
  })
  it('401 → 抛错（token 失效）', async () => {
    const store = createGistStore({
      getToken: token,
      fetchImpl: jsonFetch(() => ({ status: 401, body: { message: 'Bad credentials' } })),
    })
    await expect(store.ensureGist()).rejects.toThrow()
  })
  it('pull 不存在（404）→ null', async () => {
    const store = createGistStore({
      getToken: token,
      fetchImpl: jsonFetch(() => ({ status: 404, body: { message: 'Not Found' } })),
    })
    expect(await store.pull('gone')).toBeNull()
  })
})
