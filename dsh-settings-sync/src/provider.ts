import { createGitHubAuth } from './github-auth.js'
import type { AuthFetch, AuthToken } from './github-auth.js'
import { createGistStore } from './gist-store.js'
import type { GistHistoryEntry } from './gist-store.js'
import { encryptBlob } from './crypto.js'
import type { EncryptedBlob } from './crypto.js'
import { DATA_FILES, ENC_FILENAME, META_FILENAME, SCHEMA_VERSION } from './model.js'
import type { FileMap, SyncMeta } from './model.js'
import { hashFiles } from './sync-engine.js'

export interface SyncProvider {
  readonly kind: 'github' | 'microsoft'
  startLogin(
    clientId: string,
  ): Promise<{ userCode: string; verificationUri: string; expiresIn: number }>
  loginStatus(): { state: 'pending' | 'success' | 'failed'; error?: string }
  logout(): Promise<void>
  account(): Promise<{ login: string } | null>
  /** 推送：明文 FileMap → gist 文件（加密模式合并为 enc blob）；返回更新后的 meta。 */
  push(files: FileMap, meta: SyncMeta, passphrase: string | null): Promise<SyncMeta>
  /** 拉取：gist 文件 → 明文 FileMap + meta；未登录/无 gist → null。 */
  pull(): Promise<{ files: FileMap; meta: SyncMeta } | null>
  listHistory(): Promise<GistHistoryEntry[]>
  fetchVersion(version: string): Promise<{ files: FileMap; meta: SyncMeta }>
  setToken(token: AuthToken | null): void
  getToken(): AuthToken | null
}

/** GitHub Provider：auth（Device Flow）+ store（私有 Gist）组合。 */
export function createGitHubProvider(opts: {
  auth: ReturnType<typeof createGitHubAuth>
  store: ReturnType<typeof createGistStore>
  fetchImpl: AuthFetch
}): SyncProvider {
  const { auth, store, fetchImpl } = opts

  function buildMeta(
    updatedAt: string,
    encrypted: boolean,
    files: Record<string, string>,
    machineId: string,
  ): SyncMeta {
    return { schemaVersion: SCHEMA_VERSION, machineId, updatedAt, encrypted, files }
  }

  function parseMeta(content: string | undefined): SyncMeta | null {
    if (content === undefined) return null
    try {
      const m = JSON.parse(content) as SyncMeta
      if (
        m.schemaVersion !== SCHEMA_VERSION ||
        m.files === null ||
        Array.isArray(m.files) ||
        typeof m.files !== 'object'
      )
        return null
      return m
    } catch {
      return null
    }
  }

  return {
    kind: 'github',
    startLogin: (clientId) => auth.startLogin(clientId),
    loginStatus: () => auth.loginStatus(),
    async logout(): Promise<void> {
      auth.setToken(null)
    },
    async account(): Promise<{ login: string } | null> {
      if (auth.getToken() === null) return null
      try {
        const res = await fetchImpl(`${'https://api.github.com'}/user`, {
          method: 'GET',
          headers: {
            authorization: `Bearer ${auth.getToken()!.accessToken}`,
            accept: 'application/vnd.github+json',
          },
          body: '',
        })
        if (res.status !== 200) return null
        const data = JSON.parse(await res.text()) as { login?: unknown }
        return typeof data.login === 'string' ? { login: data.login } : null
      } catch {
        return null
      }
    },

    async push(files, meta, passphrase): Promise<SyncMeta> {
      const { gistId } = await store.ensureGist()
      const encrypted = meta.encrypted || passphrase !== null
      if (encrypted) {
        if (passphrase === null) throw new Error('passphrase required for encrypted sync')
        const blob: EncryptedBlob = await encryptBlob(passphrase, JSON.stringify(files))
        const encFiles = { [ENC_FILENAME]: JSON.stringify(blob) }
        const pending = buildMeta(
          new Date().toISOString(),
          true,
          hashFiles(encFiles),
          meta.machineId,
        )
        const { updatedAt } = await store.push(
          gistId,
          { [META_FILENAME]: JSON.stringify(pending), ...encFiles },
          [...DATA_FILES], // 清理历史明文文件（明文→加密切换后不残留）
        )
        return { ...pending, updatedAt }
      }
      const plainFiles: Record<string, string> = {}
      for (const [name, content] of Object.entries(files)) {
        if (content !== null) plainFiles[name] = content
      }
      const deleteNames = Object.keys(files).filter((n) => files[n] === null)
      const pending = buildMeta(
        new Date().toISOString(),
        false,
        hashFiles(plainFiles),
        meta.machineId,
      )
      const { updatedAt } = await store.push(
        gistId,
        { [META_FILENAME]: JSON.stringify(pending), ...plainFiles },
        deleteNames,
      )
      return { ...pending, updatedAt }
    },

    async pull(): Promise<{ files: FileMap; meta: SyncMeta } | null> {
      const token = auth.getToken()
      if (token === null) return null
      const { gistId } = await store.ensureGist()
      const snap = await store.pull(gistId)
      if (snap === null) return null
      const meta = parseMeta(snap.files[META_FILENAME])
      if (meta === null) return null
      // 时间线真源 = Gist 服务器 updated_at（meta 文件内的 updatedAt 仅为推送时占位）
      meta.updatedAt = snap.updatedAt
      if (meta.encrypted) {
        const enc = snap.files[ENC_FILENAME]
        if (enc === undefined) return null
        // 不解密：明文由 sync-service 用口令解密（解密失败 → 口令错误提示）
        return { files: { [ENC_FILENAME]: enc }, meta }
      }
      const files: FileMap = {}
      for (const name of Object.keys(snap.files)) {
        if (name === META_FILENAME) continue
        files[name] = snap.files[name]
      }
      // 4 个数据文件缺失 → null（与本地快照形状一致）
      for (const name of DATA_FILES) {
        if (!(name in files)) files[name] = null
      }
      return { files, meta }
    },

    async listHistory(): Promise<GistHistoryEntry[]> {
      const { gistId } = await store.ensureGist()
      return store.listHistory(gistId)
    },

    async fetchVersion(version: string): Promise<{ files: FileMap; meta: SyncMeta }> {
      const { gistId } = await store.ensureGist()
      const raw = await store.fetchVersion(gistId, version)
      const meta = parseMeta(raw[META_FILENAME])
      if (meta === null) throw new Error('invalid meta in version')
      if (meta.encrypted) {
        const enc = raw[ENC_FILENAME]
        if (enc === undefined) throw new Error('missing encrypted blob')
        return { files: { [ENC_FILENAME]: enc }, meta }
      }
      const files: FileMap = {}
      for (const [name, content] of Object.entries(raw)) {
        if (name === META_FILENAME) continue
        files[name] = content
      }
      // 4 个数据文件缺失 → null（与 pull 的明文形状一致）
      for (const name of DATA_FILES) {
        if (!(name in files)) files[name] = null
      }
      return { files, meta }
    },

    setToken: (t) => auth.setToken(t),
    getToken: () => auth.getToken(),
  }
}
