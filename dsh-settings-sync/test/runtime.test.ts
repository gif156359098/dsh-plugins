import { describe, expect, it, vi } from 'vitest'
import { createRoutesFrom } from '../src/runtime.js'
import type { SyncService } from '../src/sync-service.js'

/** vi.fn 记录的 SyncService 假件：每个方法返回最小合法形状，断言只关心调用透传。 */
function service(): SyncService & Record<string, ReturnType<typeof vi.fn>> {
  const status = vi.fn(async () => ({
    loggedIn: false,
    account: null,
    config: { autoSync: true, encryption: { enabled: false, passphrase: null }, clientId: '' },
    lastSyncAt: null,
    lastRemoteAt: null,
    conflict: null,
    error: null,
    syncing: false,
  }))
  const startLogin = vi.fn(async () => ({
    userCode: 'UC',
    verificationUri: 'https://github.com/login/device',
    expiresIn: 900,
  }))
  const loginStatus = vi.fn(async () => ({ state: 'pending' as const }))
  const logout = vi.fn(async () => {})
  const syncNow = vi.fn(async () => ({ result: 'no-change' as const }))
  const resolveConflict = vi.fn(async () => ({ result: 'pushed' as const }))
  const history = vi.fn(async () => [])
  const restore = vi.fn(async () => ({ installed: [] }))
  const getConfig = vi.fn(async () => ({
    autoSync: true,
    encryption: { enabled: false, passphrase: null },
    clientId: '',
  }))
  const setConfig = vi.fn(async () => ({
    autoSync: true,
    encryption: { enabled: false, passphrase: null },
    clientId: '',
  }))
  const handleLocalChange = vi.fn(async () => {})
  const restoreSession = vi.fn(async () => {})
  return {
    status,
    startLogin,
    loginStatus,
    logout,
    syncNow,
    resolveConflict,
    history,
    restore,
    getConfig,
    setConfig,
    handleLocalChange,
    restoreSession,
  } as unknown as SyncService & Record<string, ReturnType<typeof vi.fn>>
}

describe('createRoutesFrom', () => {
  it('10 个方法逐一透传：setConfig 第二参 oldPassphrase、restore 的 version/passphrase、resolveConflict 的 choice', async () => {
    const svc = service()
    const routes = createRoutesFrom(svc)

    await routes.status()
    expect(svc.status).toHaveBeenCalledTimes(1)

    await routes.startLogin()
    expect(svc.startLogin).toHaveBeenCalledTimes(1)

    await routes.loginStatus()
    expect(svc.loginStatus).toHaveBeenCalledTimes(1)

    await routes.logout()
    expect(svc.logout).toHaveBeenCalledTimes(1)

    await routes.syncNow()
    expect(svc.syncNow).toHaveBeenCalledTimes(1)

    await routes.resolveConflict('remote')
    expect(svc.resolveConflict).toHaveBeenCalledWith('remote')

    await routes.history()
    expect(svc.history).toHaveBeenCalledTimes(1)

    await routes.restore('v1', 'secret')
    expect(svc.restore).toHaveBeenCalledWith('v1', 'secret')

    await routes.getConfig()
    expect(svc.getConfig).toHaveBeenCalledTimes(1)

    const patch = { clientId: 'cid', encryption: { enabled: false, passphrase: null } }
    await routes.setConfig(patch, 'old-pass')
    expect(svc.setConfig).toHaveBeenCalledWith(patch, 'old-pass')
  })
})
