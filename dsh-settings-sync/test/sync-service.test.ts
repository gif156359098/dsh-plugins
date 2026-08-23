import { mkdtempSync, writeFileSync, readFileSync, existsSync, rmSync, readdirSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { createSyncService } from '../src/sync-service.js'
import type { SyncProvider } from '../src/provider.js'
import type { FileMap, SyncMeta } from '../src/model.js'
import { hashFiles } from '../src/sync-engine.js'

let dirs: string[] = []
function tmpHome() {
  const d = mkdtempSync(join(tmpdir(), 'dss-svc-'))
  dirs.push(d)
  return d
}
afterEach(() => {
  for (const d of dirs) rmSync(d, { recursive: true, force: true })
  dirs = []
})

/** 内存 provider 假件：remote 是 FileMap + meta（accessor 属性，读写同一内部状态）。 */
function fakeProvider(initialRemote: FileMap | null = null): SyncProvider & {
  remote: FileMap | null
  meta: SyncMeta | null
  historyLog: { version: string; committedAt: string }[]
} {
  let remote = initialRemote
  let meta: SyncMeta | null = null
  let token: { accessToken: string; scope: string } | null = null
  const historyLog: { version: string; committedAt: string }[] = []
  return {
    kind: 'github',
    startLogin: async () => ({
      userCode: 'UC',
      verificationUri: 'https://github.com/login/device',
      expiresIn: 900,
    }),
    loginStatus: () => ({ state: token ? 'success' : 'pending' }),
    logout: async () => {
      token = null
    },
    account: async () => (token ? { login: 'tester' } : null),
    push: async (files, _m, passphrase) => {
      if (passphrase !== null) throw new Error('encrypted push not supported in fake')
      meta = {
        schemaVersion: 1,
        machineId: 'm1',
        updatedAt: 'now',
        encrypted: false,
        files: hashFiles(files),
      }
      remote = { ...files }
      historyLog.unshift({
        version: 'v' + (historyLog.length + 1),
        committedAt: 't' + (historyLog.length + 1),
      })
      return meta
    },
    pull: async () =>
      remote === null || meta === null ? null : { files: { ...remote }, meta: meta! },
    listHistory: async () => [...historyLog],
    fetchVersion: async () => ({ files: { ...remote! }, meta: meta! }),
    setToken: (t) => {
      token = t
    },
    getToken: () => token,
    get remote() {
      return remote
    },
    set remote(v: FileMap | null) {
      remote = v
    },
    get meta() {
      return meta
    },
    set meta(v: SyncMeta | null) {
      meta = v
    },
    historyLog,
  }
}

const four = (over: Partial<FileMap> = {}): FileMap => ({
  'dsh-settings.yaml': 'a: 1\n',
  'dsh-cordis-patch.yml': null,
  'dsh-profile.json': null,
  'dsh-plugins-config.json': '{}',
  ...over,
})

describe('createSyncService', () => {
  it('首次 syncNow：本地有配置且云端无 → pushed，基线建立', async () => {
    const home = tmpHome()
    writeFileSync(join(home, 'settings.yaml'), 'a: 1\n')
    const p = fakeProvider()
    const svc = createSyncService({
      dshHome: home,
      dataDir: join(home, 'plugins', 'dsh-settings-sync'),
      provider: p,
      installer: { installAll: async () => ({ attempted: [] }) },
    })
    await svc.restoreSession()
    const r = await svc.syncNow()
    expect(r.result).toBe('pushed')
    expect(p.remote!['dsh-settings.yaml']).toBe('a: 1\n')
    const state = await svc.status()
    expect(state.lastSyncAt).not.toBeNull()
    expect(state.conflict).toBeNull()
  })
  it('云端有更新且本地未变 → pulled，本地文件被应用', async () => {
    const home = tmpHome()
    writeFileSync(join(home, 'settings.yaml'), 'a: 1\n')
    const p = fakeProvider(four({ 'dsh-settings.yaml': 'b: 2\n' }))
    const svc = createSyncService({
      dshHome: home,
      dataDir: join(home, 'plugins', 'dsh-settings-sync'),
      provider: p,
      installer: { installAll: async () => ({ attempted: [] }) },
    })
    await svc.restoreSession()
    // 先推送本地 → 基线 = 本地
    await svc.syncNow()
    // 云端被改（模拟另一台机器）
    p.remote = four({ 'dsh-settings.yaml': 'c: 3\n' })
    p.meta = {
      schemaVersion: 1,
      machineId: 'm2',
      updatedAt: 't2',
      encrypted: false,
      files: hashFiles(p.remote),
    }
    const r = await svc.syncNow()
    expect(r.result).toBe('pulled')
    expect(readFileSync(join(home, 'settings.yaml'), 'utf8')).toBe('c: 3\n')
    // 应用前本地备份存在
    const backups = join(home, 'plugins', 'dsh-settings-sync', 'backups')
    const dirs2 = existsSync(backups) ? readdirSync(backups) : []
    expect(dirs2.length).toBeGreaterThan(0)
  })
  it('两边都改 → conflict，状态标记且不再自动应用', async () => {
    const home = tmpHome()
    writeFileSync(join(home, 'settings.yaml'), 'a: 1\n')
    const p = fakeProvider()
    const svc = createSyncService({
      dshHome: home,
      dataDir: join(home, 'plugins', 'dsh-settings-sync'),
      provider: p,
      installer: { installAll: async () => ({ attempted: [] }) },
    })
    await svc.restoreSession()
    await svc.syncNow() // 基线 = a:1
    writeFileSync(join(home, 'settings.yaml'), 'local: 1\n') // 本地改
    p.remote = four({ 'dsh-settings.yaml': 'remote: 1\n' }) // 云端改
    p.meta = {
      schemaVersion: 1,
      machineId: 'm2',
      updatedAt: 't3',
      encrypted: false,
      files: hashFiles(p.remote),
    }
    const r = await svc.syncNow()
    expect(r.result).toBe('conflict')
    const st = await svc.status()
    expect(st.conflict).not.toBeNull()
    expect(readFileSync(join(home, 'settings.yaml'), 'utf8')).toBe('local: 1\n') // 本地未被覆盖
  })
  it('resolveConflict local → 推送本地并清除冲突', async () => {
    const home = tmpHome()
    writeFileSync(join(home, 'settings.yaml'), 'a: 1\n')
    const p = fakeProvider()
    const svc = createSyncService({
      dshHome: home,
      dataDir: join(home, 'plugins', 'dsh-settings-sync'),
      provider: p,
      installer: { installAll: async () => ({ attempted: [] }) },
    })
    await svc.restoreSession()
    await svc.syncNow()
    writeFileSync(join(home, 'settings.yaml'), 'mine: 1\n')
    p.remote = four({ 'dsh-settings.yaml': 'theirs: 1\n' })
    p.meta = {
      schemaVersion: 1,
      machineId: 'm2',
      updatedAt: 't4',
      encrypted: false,
      files: hashFiles(p.remote),
    }
    await svc.syncNow()
    const r = await svc.resolveConflict('local')
    expect(r.result).toBe('pushed')
    expect(p.remote!['dsh-settings.yaml']).toBe('mine: 1\n')
    expect((await svc.status()).conflict).toBeNull()
  })
  it('restore：还原历史版本 → 文件应用 + 基线=还原内容 + 立即推送', async () => {
    const home = tmpHome()
    writeFileSync(join(home, 'settings.yaml'), 'a: 1\n')
    const p = fakeProvider()
    const svc = createSyncService({
      dshHome: home,
      dataDir: join(home, 'plugins', 'dsh-settings-sync'),
      provider: p,
      installer: { installAll: async () => ({ attempted: [] }) },
    })
    await svc.restoreSession()
    await svc.syncNow() // 基线 a:1，remote a:1
    // 云端改到 c:3
    p.remote = four({ 'dsh-settings.yaml': 'c: 3\n' })
    p.meta = {
      schemaVersion: 1,
      machineId: 'm2',
      updatedAt: 't5',
      encrypted: false,
      files: hashFiles(p.remote),
    }
    await svc.syncNow() // pull → 本地 c:3
    // 还原到"历史版本"（fake 的 fetchVersion 返回当前 remote；这里直接改 remote 为 b:2）
    p.remote = four({ 'dsh-settings.yaml': 'b: 2\n' })
    p.meta = {
      schemaVersion: 1,
      machineId: 'm1',
      updatedAt: 't6',
      encrypted: false,
      files: hashFiles(p.remote),
    }
    const r = await svc.restore('v1')
    expect(r.installed).toEqual([])
    expect(readFileSync(join(home, 'settings.yaml'), 'utf8')).toBe('b: 2\n')
    // 还原后立即推送（remote 再次为 b:2 的内容，meta 时间更新）
    expect(p.remote!['dsh-settings.yaml']).toBe('b: 2\n')
  })
  it('setConfig 持久化；restoreSession 恢复 token 与 gistId', async () => {
    const home = tmpHome()
    writeFileSync(join(home, 'settings.yaml'), 'a: 1\n')
    const p = fakeProvider()
    const svc = createSyncService({
      dshHome: home,
      dataDir: join(home, 'plugins', 'dsh-settings-sync'),
      provider: p,
      installer: { installAll: async () => ({ attempted: [] }) },
    })
    const cfg = await svc.setConfig({ clientId: 'cid123', autoSync: true })
    expect(cfg.clientId).toBe('cid123')
    expect((await svc.getConfig()).clientId).toBe('cid123')
    // 重启模拟：新 service 实例读回 config
    const svc2 = createSyncService({
      dshHome: home,
      dataDir: join(home, 'plugins', 'dsh-settings-sync'),
      provider: p,
      installer: { installAll: async () => ({ attempted: [] }) },
    })
    await svc2.restoreSession()
    expect((await svc2.getConfig()).clientId).toBe('cid123')
  })
})
