import { randomUUID } from 'node:crypto'
import { join } from 'node:path'
import { collectLocalFiles, applyRemoteFiles } from './snapshot.js'
import { decide, hashFiles } from './sync-engine.js'
import type { SyncProvider } from './provider.js'
import type { InstallOutcome } from './installer.js'
import { readJson, removeFile, writeJsonAtomic } from './store.js'
import { decryptBlob } from './crypto.js'
import { ENC_FILENAME } from './model.js'
import type { FileMap, PluginConfig, SyncMeta, SyncState } from './model.js'

export interface SyncStatus {
  loggedIn: boolean
  account: string | null
  config: PluginConfig
  lastSyncAt: string | null
  lastRemoteAt: string | null
  conflict: { localAt: string; remoteAt: string } | null
  error: string | null
  syncing: boolean
}

export interface SyncService {
  status(): Promise<SyncStatus>
  startLogin(): Promise<{ userCode: string; verificationUri: string; expiresIn: number }>
  loginStatus(): Promise<{
    state: 'pending' | 'success' | 'failed'
    error?: string
    account?: string | null
  }>
  logout(): Promise<void>
  syncNow(): Promise<{ result: 'pushed' | 'pulled' | 'no-change' | 'conflict' }>
  resolveConflict(
    choice: 'local' | 'remote',
  ): Promise<{ result: 'pushed' | 'pulled'; installed?: InstallOutcome[] }>
  history(): Promise<{ version: string; committedAt: string }[]>
  restore(version: string, passphrase?: string): Promise<{ installed: InstallOutcome[] }>
  getConfig(): Promise<PluginConfig>
  setConfig(patch: Partial<PluginConfig>, oldPassphrase?: string): Promise<PluginConfig>
  handleLocalChange(): Promise<void>
  restoreSession(): Promise<void>
}

const DEFAULT_CONFIG: PluginConfig = {
  autoSync: true,
  encryption: { enabled: false, passphrase: null },
  clientId: '',
}

function statePath(dataDir: string): string {
  return join(dataDir, 'state.json')
}
function configPath(dataDir: string): string {
  return join(dataDir, 'config.json')
}
function tokenPath(dataDir: string): string {
  return join(dataDir, 'token.json')
}

/** 引擎编排：状态持久化、同步决策执行、冲突/还原/配置。 */
export function createSyncService(opts: {
  dshHome: string
  dataDir: string
  provider: SyncProvider
  installer: {
    installAll(
      bundles: string[],
      deps: Record<string, string>,
    ): Promise<{ attempted: InstallOutcome[] }>
  }
  now?: () => string
}): SyncService {
  const { dshHome, dataDir, provider, installer } = opts
  const now = opts.now ?? (() => new Date().toISOString())
  let error: string | null = null
  let syncing = false

  async function loadConfig(): Promise<PluginConfig> {
    const cfg = await readJson<Partial<PluginConfig>>(configPath(dataDir), {})
    return {
      autoSync: cfg.autoSync ?? DEFAULT_CONFIG.autoSync,
      encryption: {
        enabled: cfg.encryption?.enabled ?? DEFAULT_CONFIG.encryption.enabled,
        passphrase:
          typeof cfg.encryption?.passphrase === 'string' ? cfg.encryption.passphrase : null,
      },
      clientId: cfg.clientId ?? DEFAULT_CONFIG.clientId,
    }
  }

  async function loadState(): Promise<SyncState> {
    const s = await readJson<Partial<SyncState>>(statePath(dataDir), {})
    return {
      machineId: s.machineId ?? randomUUID(),
      gistId: s.gistId ?? null,
      baseline: s.baseline ?? null,
      lastSyncAt: s.lastSyncAt ?? null,
      lastRemoteAt: s.lastRemoteAt ?? null,
      conflict: s.conflict ?? null,
    }
  }

  async function saveState(state: SyncState): Promise<void> {
    await writeJsonAtomic(statePath(dataDir), state)
  }

  /** 本地文件 mtime 摘要（冲突展示用）。 */
  async function localAt(): Promise<string> {
    try {
      const { stat } = await import('node:fs/promises')
      const st = await stat(join(dshHome, 'settings.yaml'))
      return st.mtime.toISOString()
    } catch {
      return now()
    }
  }

  /** 加密模式：把云端 enc blob 解密为明文 FileMap；无口令/口令错 → 抛错。 */
  async function decryptRemote(
    files: FileMap,
    meta: SyncMeta,
    passphrase: string | null,
  ): Promise<FileMap> {
    const enc = files[ENC_FILENAME]
    if (typeof enc !== 'string') throw new Error('missing encrypted blob')
    if (passphrase === null) throw new Error('passphrase required')
    const blob: unknown = JSON.parse(enc)
    const plain = JSON.parse(await decryptBlob(passphrase, blob)) as FileMap
    return plain
  }

  /** 推送明文 FileMap（含 meta 构建）。 */
  async function pushFiles(files: FileMap): Promise<SyncMeta> {
    const cfg = await loadConfig()
    const state = await loadState()
    const passphrase = cfg.encryption.enabled ? cfg.encryption.passphrase : null
    const meta = await provider.push(
      files,
      {
        schemaVersion: 1,
        machineId: state.machineId,
        updatedAt: now(),
        encrypted: cfg.encryption.enabled,
        files: {},
      },
      passphrase,
    )
    return meta
  }

  /**
   * 以远程为准应用：备份 → 写文件 → 基线=远程明文 hash → 状态推进（含冲突清除）。
   * 基线统一存明文 hash：加密模式若存 enc blob hash，三方对比的 key 空间与
   * local/remote（解密后明文）错开，decide 将永远判 conflict。
   */
  async function applyPull(files: FileMap, meta: SyncMeta, state: SyncState): Promise<void> {
    const backupDir = join(dataDir, 'backups', now().replace(/[:.]/g, '-'))
    await applyRemoteFiles(dshHome, files, backupDir)
    state.baseline = hashFiles(files)
    state.lastSyncAt = now()
    state.lastRemoteAt = meta.updatedAt
    state.conflict = null
    await saveState(state)
  }

  /** 同步主体：本地快照 vs 云端（解密后） vs 基线。 */
  async function syncNow(): Promise<{ result: 'pushed' | 'pulled' | 'no-change' | 'conflict' }> {
    if (syncing) return { result: 'no-change' }
    error = null // 每次同步开始清除陈旧错误；失败由 catch 重新设置
    syncing = true
    try {
      const cfg = await loadConfig()
      const state = await loadState()
      const local = await collectLocalFiles(dshHome)
      const remoteRaw = await provider.pull()
      let remote: FileMap | null = null
      let remoteMeta: SyncMeta | null = null
      if (remoteRaw !== null) {
        remoteMeta = remoteRaw.meta
        remote = remoteMeta.encrypted
          ? await decryptRemote(
              remoteRaw.files,
              remoteMeta,
              cfg.encryption.enabled ? cfg.encryption.passphrase : null,
            )
          : remoteRaw.files
      }
      const baseline = state.baseline
      if (remote === null) {
        // 云端从未有数据 → 首次推送
        const meta = await pushFiles(local)
        state.baseline = hashFiles(local)
        state.lastSyncAt = now()
        state.lastRemoteAt = meta.updatedAt
        state.conflict = null
        await saveState(state)
        return { result: 'pushed' }
      }
      const decision = decide(local, remote, baseline)
      if (decision.kind === 'conflict') {
        state.conflict = { localAt: await localAt(), remoteAt: remoteMeta?.updatedAt ?? now() }
        state.lastRemoteAt = remoteMeta?.updatedAt ?? state.lastRemoteAt
        await saveState(state)
        return { result: 'conflict' }
      }
      if (decision.kind === 'push') {
        const meta = await pushFiles(local)
        state.baseline = hashFiles(local)
        state.lastSyncAt = now()
        state.lastRemoteAt = meta.updatedAt
        state.conflict = null
        await saveState(state)
        return { result: 'pushed' }
      }
      if (decision.kind === 'pull') {
        await applyPull(remote, remoteMeta!, state)
        return { result: 'pulled' }
      }
      if (baseline === null) {
        // 双方一致但从未同步 → 首次推送
        const meta = await pushFiles(local)
        state.baseline = hashFiles(local)
        state.lastSyncAt = now()
        state.lastRemoteAt = meta.updatedAt
        await saveState(state)
        return { result: 'pushed' }
      }
      return { result: 'no-change' }
    } catch (err) {
      error = err instanceof Error ? err.message : String(err)
      throw err
    } finally {
      syncing = false
    }
  }

  /**
   * 加密 → 明文转换：云端加密数据先解密、以明文推送（新配置保存前执行）。
   * 口令错/网络错 → 抛错，调用方不得保存新配置。
   */
  async function convertToPlain(oldPassphrase: string | null): Promise<void> {
    const raw = await provider.pull()
    if (raw === null || !raw.meta.encrypted) return // 云端无数据或已是明文 → 无需转换
    const files = await decryptRemote(raw.files, raw.meta, oldPassphrase) // 口令错 → 抛错
    const state = await loadState()
    const meta = await provider.push(
      files,
      {
        schemaVersion: 1,
        machineId: state.machineId,
        updatedAt: now(),
        encrypted: false,
        files: {},
      },
      null,
    )
    state.baseline = hashFiles(files)
    state.lastSyncAt = now()
    state.lastRemoteAt = meta.updatedAt
    state.conflict = null
    await saveState(state)
  }

  /** 从快照文件解出插件清单并自动安装（dsh-profile.json → bundles/deps → installAll）。 */
  async function installFromProfile(files: FileMap): Promise<InstallOutcome[]> {
    const profileRaw = files['dsh-profile.json']
    if (typeof profileRaw !== 'string') return []
    const profile = JSON.parse(profileRaw) as { packageJson?: unknown }
    if (typeof profile.packageJson !== 'string') return []
    const pkg = JSON.parse(profile.packageJson) as {
      dsh?: { profile?: { bundles?: string[] } }
      dependencies?: Record<string, string>
    }
    const bundles = pkg.dsh?.profile?.bundles ?? []
    const deps = pkg.dependencies ?? {}
    return (await installer.installAll(bundles, deps)).attempted
  }

  return {
    async status(): Promise<SyncStatus> {
      const cfg = await loadConfig()
      const state = await loadState()
      return {
        loggedIn: provider.getToken() !== null,
        account: provider.getToken() === null ? null : ((await provider.account())?.login ?? null),
        config: cfg,
        lastSyncAt: state.lastSyncAt,
        lastRemoteAt: state.lastRemoteAt,
        conflict: state.conflict,
        error,
        syncing,
      }
    },

    async startLogin() {
      const cfg = await loadConfig()
      if (cfg.clientId === '') throw new Error('clientId not configured')
      return provider.startLogin(cfg.clientId)
    },

    async loginStatus() {
      const ls = provider.loginStatus()
      if (ls.state === 'success') {
        // 持久化 token
        const tok = provider.getToken()
        if (tok !== null) {
          await writeJsonAtomic(tokenPath(dataDir), tok)
          const account = await provider.account()
          // 登录成功立即做首次同步
          try {
            await syncNow()
          } catch {
            /* 首次同步失败不阻塞登录态 */
          }
          return { state: 'success', account: account?.login ?? null }
        }
      }
      return { state: ls.state, error: ls.state === 'failed' ? ls.error : undefined }
    },

    async logout() {
      await provider.logout()
      await removeFile(tokenPath(dataDir))
      const state = await loadState()
      state.baseline = null
      state.conflict = null
      state.lastSyncAt = null
      state.lastRemoteAt = null
      await saveState(state)
    },

    syncNow,
    async resolveConflict(
      choice: 'local' | 'remote',
    ): Promise<{ result: 'pushed' | 'pulled'; installed?: InstallOutcome[] }> {
      const state = await loadState()
      if (state.conflict === null) throw new Error('no conflict')
      if (choice === 'local') {
        const local = await collectLocalFiles(dshHome)
        const meta = await pushFiles(local)
        state.baseline = hashFiles(local)
        state.lastSyncAt = now()
        state.lastRemoteAt = meta.updatedAt
        state.conflict = null
        error = null
        await saveState(state)
        return { result: 'pushed' }
      }
      // remote：冲突态三方都变，decide 必然再判 conflict，须绕过三方对比直接以远程为准
      const cfg = await loadConfig()
      const raw = await provider.pull()
      if (raw === null) throw new Error('remote unavailable')
      const files = raw.meta.encrypted
        ? await decryptRemote(
            raw.files,
            raw.meta,
            cfg.encryption.enabled ? cfg.encryption.passphrase : null,
          )
        : raw.files
      await applyPull(files, raw.meta, state)
      error = null
      // 新机首同步冲突选「用云端」：按远程清单自动安装插件（与 restore 一致）
      const installed = await installFromProfile(files)
      return { result: 'pulled', installed }
    },

    async history() {
      if (provider.getToken() === null) return []
      return provider.listHistory()
    },

    async restore(version: string, passphrase?: string): Promise<{ installed: InstallOutcome[] }> {
      const cfg = await loadConfig()
      const state = await loadState()
      const v = await provider.fetchVersion(version)
      let files: FileMap
      if (v.meta.encrypted) {
        files = await decryptRemote(v.files, v.meta, passphrase ?? cfg.encryption.passphrase)
      } else {
        files = v.files
      }
      const backupDir = join(dataDir, 'backups', now().replace(/[:.]/g, '-'))
      await applyRemoteFiles(dshHome, files, backupDir)
      // 基线 = 还原内容（明文 hash），立即推送（云端历史归位）
      const pushedMeta = await pushFiles(files)
      state.baseline = hashFiles(files)
      state.lastSyncAt = now()
      state.lastRemoteAt = pushedMeta.updatedAt
      state.conflict = null
      await saveState(state)
      // 插件安装：从 dsh-profile.json 解出 bundles/deps
      const installed = await installFromProfile(files)
      return { installed }
    },

    async getConfig() {
      return loadConfig()
    },

    async setConfig(patch: Partial<PluginConfig>, oldPassphrase?: string) {
      const cfg = await loadConfig()
      const next: PluginConfig = {
        autoSync: patch.autoSync ?? cfg.autoSync,
        encryption: {
          enabled: patch.encryption?.enabled ?? cfg.encryption.enabled,
          passphrase:
            patch.encryption?.passphrase !== undefined
              ? patch.encryption.passphrase
              : cfg.encryption.passphrase,
        },
        clientId: patch.clientId ?? cfg.clientId,
      }
      // 加密 → 明文：先转换云端（成功才保存新配置；失败抛错，配置保持加密态）
      if (cfg.encryption.enabled === true && patch.encryption?.enabled === false) {
        await convertToPlain(oldPassphrase ?? null)
      }
      await writeJsonAtomic(configPath(dataDir), next)
      return next
    },

    async handleLocalChange() {
      if (provider.getToken() === null) return // 未登录不触发同步（避免把"未登录"误记为错误）
      if (!(await loadConfig()).autoSync) return
      const state = await loadState()
      if (state.conflict !== null) return // 冲突期间不自动推送
      try {
        await syncNow()
      } catch (err) {
        error = err instanceof Error ? err.message : String(err)
      }
    },

    async restoreSession() {
      const cfg = await loadConfig()
      const tok = await readJson<{ accessToken?: unknown; scope?: unknown }>(tokenPath(dataDir), {})
      if (typeof tok.accessToken === 'string' && tok.scope === 'gist') {
        provider.setToken({ accessToken: tok.accessToken, scope: 'gist' })
      }
      // 会话恢复后按配置执行一次同步（autoSync 关闭则跳过）
      if (provider.getToken() !== null && cfg.autoSync) {
        try {
          await syncNow()
        } catch (err) {
          error = err instanceof Error ? err.message : String(err)
        }
      }
    },
  }
}
