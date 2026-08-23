import { describe, expect, it } from 'vitest'
import { createGitHubProvider } from '../src/provider.js'
import { createGitHubAuth } from '../src/github-auth.js'
import { createGistStore } from '../src/gist-store.js'
import { decryptBlob } from '../src/crypto.js'
import { ENC_FILENAME, META_FILENAME, SCHEMA_VERSION } from '../src/model.js'
import type { SyncMeta } from '../src/model.js'
import type { AuthFetch } from '../src/github-auth.js'
import type { GistFetch } from '../src/gist-store.js'

const API = 'https://api.github.com'

function makeProvider(
  handler: (
    url: string,
    init: { method: string; body?: string },
  ) => { status: number; body: unknown },
) {
  const authFetch: AuthFetch = async (url, init) => {
    const r = handler(url, { method: init.method, body: init.body })
    return { status: r.status, text: async () => JSON.stringify(r.body) }
  }
  const gistFetch: GistFetch = async (url, init) => {
    const r = handler(url, { method: init.method, body: init.body })
    return { status: r.status, text: async () => JSON.stringify(r.body) }
  }
  const auth = createGitHubAuth(authFetch)
  auth.setToken({ accessToken: 'tok', scope: 'gist' })
  const store = createGistStore({ getToken: () => auth.getToken(), fetchImpl: gistFetch })
  return createGitHubProvider({ auth, store, machineId: 'm1', fetchImpl: authFetch })
}

describe('createGitHubProvider', () => {
  it('push 明文模式：gist 收到 meta + 4 数据文件，meta.files 为 hash', async () => {
    const provider = makeProvider((url, init) => {
      if (url === `${API}/gists?per_page=100`) return { status: 200, body: [] }
      if (url === `${API}/gists`) return { status: 201, body: { id: 'g1' } }
      if (url === `${API}/gists/g1`) {
        const body = JSON.parse(init.body ?? '{}') as { files: Record<string, { content: string }> }
        const names = Object.keys(body.files).sort()
        expect(names).toEqual([
          'dsh-cordis-patch.yml',
          'dsh-plugins-config.json',
          'dsh-profile.json',
          'dsh-settings.yaml',
          META_FILENAME,
        ])
        const meta = JSON.parse(body.files[META_FILENAME].content) as SyncMeta
        expect(meta.encrypted).toBe(false)
        expect(meta.schemaVersion).toBe(SCHEMA_VERSION)
        expect(meta.machineId).toBe('m1')
        expect(Object.keys(meta.files).sort()).toEqual(['dsh-settings.yaml'])
        return { status: 200, body: { updated_at: 't1' } }
      }
      throw new Error(`unexpected ${url}`)
    })
    const meta = await provider.push(
      {
        'dsh-settings.yaml': 'a: 1\n',
        'dsh-cordis-patch.yml': null,
        'dsh-profile.json': null,
        'dsh-plugins-config.json': null,
      },
      {
        schemaVersion: SCHEMA_VERSION,
        machineId: 'm1',
        updatedAt: 'now',
        encrypted: false,
        files: {},
      },
      null,
    )
    expect(meta.updatedAt).toBe('t1')
    expect(Object.keys(meta.files)).toHaveLength(1)
  })
  it('push 加密模式：gist 只有 meta + enc，meta 记录 enc hash；pull 可解密还原明文', async () => {
    let encContent = ''
    const provider = makeProvider((url, init) => {
      if (url === `${API}/gists?per_page=100`) return { status: 200, body: [] }
      if (url === `${API}/gists`) return { status: 201, body: { id: 'g1' } }
      if (url === `${API}/gists/g1` && init.method === 'PATCH') {
        const body = JSON.parse(init.body ?? '{}') as { files: Record<string, { content: string }> }
        const names = Object.keys(body.files).sort()
        expect(names).toEqual([ENC_FILENAME, META_FILENAME])
        encContent = body.files[ENC_FILENAME].content
        return { status: 200, body: { updated_at: 't1' } }
      }
      if (url === `${API}/gists/g1` && init.method === 'GET') {
        return {
          status: 200,
          body: {
            updated_at: 't1',
            files: {
              [META_FILENAME]: {
                content: JSON.stringify({
                  schemaVersion: SCHEMA_VERSION,
                  machineId: 'm1',
                  updatedAt: 't1',
                  encrypted: true,
                  files: { [ENC_FILENAME]: 'h' },
                }),
              },
              [ENC_FILENAME]: { content: encContent },
            },
          },
        }
      }
      throw new Error(`unexpected ${url}`)
    })
    const plain = {
      'dsh-settings.yaml': 'secret: 1\n',
      'dsh-cordis-patch.yml': null,
      'dsh-profile.json': null,
      'dsh-plugins-config.json': '{}',
    }
    const meta = await provider.push(
      plain,
      {
        schemaVersion: SCHEMA_VERSION,
        machineId: 'm1',
        updatedAt: 'now',
        encrypted: true,
        files: {},
      },
      '口令',
    )
    expect(meta.encrypted).toBe(true)
    expect(Object.keys(meta.files)).toEqual([ENC_FILENAME])
    const pulled = await provider.pull()
    expect(pulled).not.toBeNull()
    expect(pulled!.meta.encrypted).toBe(true)
    // pull 不解密（解密由 sync-service 持口令完成）；此处验证 enc 载荷可被 crypto 解密
    const blob = JSON.parse(encContent) as Parameters<typeof decryptBlob>[1]
    const decrypted = JSON.parse(await decryptBlob('口令', blob)) as Record<string, string | null>
    expect(decrypted['dsh-settings.yaml']).toBe('secret: 1\n')
  })
  it('account：GET /user 返回 login', async () => {
    const provider = makeProvider((url) => {
      if (url === `${API}/user`) return { status: 200, body: { login: 'gif156359098' } }
      throw new Error(`unexpected ${url}`)
    })
    expect(await provider.account()).toEqual({ login: 'gif156359098' })
  })
  it('未登录 pull → null', async () => {
    const provider = makeProvider(() => {
      throw new Error('should not call')
    })
    provider.setToken(null)
    expect(await provider.pull()).toBeNull()
  })
})
