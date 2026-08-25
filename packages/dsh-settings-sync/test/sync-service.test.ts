import { mkdtempSync, writeFileSync, readFileSync, existsSync, rmSync, readdirSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { createSyncService } from '../src/sync-service.js'
import type { SyncProvider } from '../src/provider.js'
import { ENC_FILENAME } from '../src/model.js'
import type { FileMap, SyncMeta } from '../src/model.js'
import { hashFiles } from '../src/sync-engine.js'
import { encryptBlob } from '../src/crypto.js'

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
  loginRequired: boolean
} {
  let remote = initialRemote
  let meta: SyncMeta | null = null
  let token: { accessToken: string; scope: string } | null = null
  let loginRequired = false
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
      if (passphrase !== null) {
        // 加密 push：真实 encryptBlob 生成 enc 载荷（与 GitHub provider 形状一致）
        const enc = JSON.stringify(await encryptBlob(passphrase, JSON.stringify(files)))
        meta = {
          schemaVersion: 1,
          machineId: 'm1',
          updatedAt: 'now',
          encrypted: true,
          files: { [ENC_FILENAME]: hashFiles({ [ENC_FILENAME]: enc })[ENC_FILENAME]! },
        }
        remote = { [ENC_FILENAME]: enc }
        historyLog.unshift({
          version: 'v' + (historyLog.length + 1),
          committedAt: 't' + (historyLog.length + 1),
        })
        return meta
      }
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
    pull: async () => {
      if (loginRequired && token === null) throw new Error('not logged in')
      return remote === null || meta === null ? null : { files: { ...remote }, meta: meta! }
    },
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
    get loginRequired() {
      return loginRequired
    },
    set loginRequired(v: boolean) {
      loginRequired = v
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
  it('瞬态失败后成功同步 → error 清除', async () => {
    const home = tmpHome()
    writeFileSync(join(home, 'settings.yaml'), 'a: 1\n')
    const p = fakeProvider()
    p.loginRequired = true // 模拟真实 provider：未登录同步抛错
    const svc = createSyncService({
      dshHome: home,
      dataDir: join(home, 'plugins', 'dsh-settings-sync'),
      provider: p,
      installer: { installAll: async () => ({ attempted: [] }) },
    })
    await expect(svc.syncNow()).rejects.toThrow('not logged in')
    expect((await svc.status()).error).toBe('not logged in')
    p.loginRequired = false
    const r = await svc.syncNow()
    expect(r.result).toBe('pushed')
    expect((await svc.status()).error).toBeNull()
  })
  it('resolveConflict remote → 拉取应用并清除冲突', async () => {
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
    writeFileSync(join(home, 'settings.yaml'), 'mine: 1\n') // 本地改
    p.remote = four({ 'dsh-settings.yaml': 'theirs: 1\n' }) // 云端改
    p.meta = {
      schemaVersion: 1,
      machineId: 'm2',
      updatedAt: 't7',
      encrypted: false,
      files: hashFiles(p.remote),
    }
    await svc.syncNow() // conflict
    expect((await svc.status()).conflict).not.toBeNull()
    const r = await svc.resolveConflict('remote')
    expect(r.result).toBe('pulled')
    expect(readFileSync(join(home, 'settings.yaml'), 'utf8')).toBe('theirs: 1\n') // 云端内容被应用
    expect(p.remote!['dsh-settings.yaml']).toBe('theirs: 1\n') // 云端未被推送覆盖
    expect((await svc.status()).conflict).toBeNull()
  })
  it('resolveConflict remote → 应用远程后按 dsh-profile.json 自动安装插件并返回 installed', async () => {
    const home = tmpHome()
    writeFileSync(join(home, 'settings.yaml'), 'a: 1\n')
    const installAll = vi.fn(async () => ({
      attempted: [{ spec: 'my-plugin@1.0.0', ok: true }],
    }))
    const p = fakeProvider()
    const svc = createSyncService({
      dshHome: home,
      dataDir: join(home, 'plugins', 'dsh-settings-sync'),
      provider: p,
      installer: { installAll },
    })
    await svc.restoreSession()
    await svc.syncNow() // 基线 = a:1
    writeFileSync(join(home, 'settings.yaml'), 'mine: 1\n') // 本地改
    p.remote = four({
      'dsh-settings.yaml': 'theirs: 1\n', // 云端改
      'dsh-profile.json': JSON.stringify({
        packageJson: JSON.stringify({
          name: 'dsh-profile-web',
          dsh: { profile: { bundles: ['@deepseek-ai/dsh-base', 'my-plugin'] } },
          dependencies: { 'my-plugin': '1.0.0', '@deepseek-ai/dsh-base': '0.1.1' },
        }),
        workspaceYaml: 'packages: []\n',
        profilePatch: '[]\n',
      }),
    })
    p.meta = {
      schemaVersion: 1,
      machineId: 'm2',
      updatedAt: 't7',
      encrypted: false,
      files: hashFiles(p.remote),
    }
    await svc.syncNow() // conflict
    const r = await svc.resolveConflict('remote')
    expect(r.result).toBe('pulled')
    // 安装结果随返回值透传；installer 收到解析出的 bundles/deps
    expect(r.installed).toEqual([{ spec: 'my-plugin@1.0.0', ok: true }])
    expect(installAll).toHaveBeenCalledWith(['@deepseek-ai/dsh-base', 'my-plugin'], {
      'my-plugin': '1.0.0',
      '@deepseek-ai/dsh-base': '0.1.1',
    })
    // 远程插件清单已应用回本地 profiles/web/package.json
    expect(readFileSync(join(home, 'profiles', 'web', 'package.json'), 'utf8')).toContain(
      'my-plugin',
    )
    expect((await svc.status()).conflict).toBeNull()
  })
  it('未登录 + autoSync on + handleLocalChange → 不抛错、error 保持 null', async () => {
    const home = tmpHome()
    writeFileSync(join(home, 'settings.yaml'), 'a: 1\n')
    const p = fakeProvider()
    p.loginRequired = true // 模拟真实 provider：未登录同步抛错
    const svc = createSyncService({
      dshHome: home,
      dataDir: join(home, 'plugins', 'dsh-settings-sync'),
      provider: p,
      installer: { installAll: async () => ({ attempted: [] }) },
    })
    await svc.restoreSession()
    writeFileSync(join(home, 'settings.yaml'), 'b: 2\n')
    await expect(svc.handleLocalChange()).resolves.toBeUndefined()
    expect((await svc.status()).error).toBeNull()
  })
  it('加密模式端到端：启用加密 → push → 云端变更 → pull 解密应用', async () => {
    const home = tmpHome()
    writeFileSync(join(home, 'settings.yaml'), 'a: 1\n')
    const p = fakeProvider()
    const svc = createSyncService({
      dshHome: home,
      dataDir: join(home, 'plugins', 'dsh-settings-sync'),
      provider: p,
      installer: { installAll: async () => ({ attempted: [] }) },
    })
    await svc.setConfig({ encryption: { enabled: true, passphrase: 'secret' } })
    await svc.restoreSession()
    const r1 = await svc.syncNow()
    expect(r1.result).toBe('pushed')
    expect(p.meta!.encrypted).toBe(true)
    expect(typeof p.remote![ENC_FILENAME]).toBe('string')
    // 云端被改（另一台机器用同一口令加密推送）
    const remotePlain = four({ 'dsh-settings.yaml': 'c: 3\n' })
    const enc = JSON.stringify(await encryptBlob('secret', JSON.stringify(remotePlain)))
    p.remote = { [ENC_FILENAME]: enc }
    p.meta = {
      schemaVersion: 1,
      machineId: 'm2',
      updatedAt: 't8',
      encrypted: true,
      files: { [ENC_FILENAME]: hashFiles({ [ENC_FILENAME]: enc })[ENC_FILENAME]! },
    }
    const r2 = await svc.syncNow()
    expect(r2.result).toBe('pulled')
    expect(readFileSync(join(home, 'settings.yaml'), 'utf8')).toBe('c: 3\n')
    expect((await svc.status()).conflict).toBeNull()
  })
  it('setConfig 持久化与重启恢复', async () => {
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
  it('加密态清除口令 + 正确 oldPassphrase → 云端转明文并保存配置', async () => {
    const home = tmpHome()
    writeFileSync(join(home, 'settings.yaml'), 'a: 1\n')
    const p = fakeProvider()
    const svc = createSyncService({
      dshHome: home,
      dataDir: join(home, 'plugins', 'dsh-settings-sync'),
      provider: p,
      installer: { installAll: async () => ({ attempted: [] }) },
    })
    await svc.setConfig({ encryption: { enabled: true, passphrase: 'secret' } })
    await svc.restoreSession()
    await svc.syncNow() // 加密推送 → 云端 = enc blob
    expect(p.meta!.encrypted).toBe(true)
    const cfg = await svc.setConfig({ encryption: { enabled: false, passphrase: null } }, 'secret')
    expect(cfg.encryption.enabled).toBe(false)
    // 云端已转明文：meta 不再标记加密，明文文件在云端
    expect(p.meta!.encrypted).toBe(false)
    expect(p.remote!['dsh-settings.yaml']).toBe('a: 1\n')
    // 状态推进：基线 = 明文内容
    const st = await svc.status()
    expect(st.lastSyncAt).not.toBeNull()
    expect(st.conflict).toBeNull()
  })
  it('加密态清除口令 + 错误口令 → 抛错且配置未保存', async () => {
    const home = tmpHome()
    writeFileSync(join(home, 'settings.yaml'), 'a: 1\n')
    const p = fakeProvider()
    const svc = createSyncService({
      dshHome: home,
      dataDir: join(home, 'plugins', 'dsh-settings-sync'),
      provider: p,
      installer: { installAll: async () => ({ attempted: [] }) },
    })
    await svc.setConfig({ encryption: { enabled: true, passphrase: 'secret' } })
    await svc.restoreSession()
    await svc.syncNow()
    expect(p.meta!.encrypted).toBe(true)
    await expect(
      svc.setConfig({ encryption: { enabled: false, passphrase: null } }, 'wrong'),
    ).rejects.toThrow()
    // 配置未保存：仍是加密态；云端未转换
    expect((await svc.getConfig()).encryption.enabled).toBe(true)
    expect(p.meta!.encrypted).toBe(true)
  })
  it('明文态清除口令 → 无转换直接保存（云端加密数据不受影响）', async () => {
    const home = tmpHome()
    writeFileSync(join(home, 'settings.yaml'), 'a: 1\n')
    const p = fakeProvider()
    // 云端是加密数据（模拟另一台机器加密过，本机为明文态）
    const enc = JSON.stringify(await encryptBlob('secret', JSON.stringify(four())))
    p.remote = { [ENC_FILENAME]: enc }
    p.meta = {
      schemaVersion: 1,
      machineId: 'm2',
      updatedAt: 't9',
      encrypted: true,
      files: { [ENC_FILENAME]: hashFiles({ [ENC_FILENAME]: enc })[ENC_FILENAME]! },
    }
    const svc = createSyncService({
      dshHome: home,
      dataDir: join(home, 'plugins', 'dsh-settings-sync'),
      provider: p,
      installer: { installAll: async () => ({ attempted: [] }) },
    })
    const cfg = await svc.setConfig({ encryption: { enabled: false, passphrase: null } })
    expect(cfg.encryption.enabled).toBe(false)
    // 未触发转换：云端保持加密
    expect(p.meta!.encrypted).toBe(true)
  })
})
