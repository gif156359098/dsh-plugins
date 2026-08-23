import { describe, expect, it, vi } from 'vitest'
import { createCardModel } from '../src/client/card-model.js'
import type { SyncApi } from '../src/client/api.js'

function api(over: Partial<SyncApi> = {}): SyncApi {
  const base: SyncApi = {
    status: async () => ({
      ok: true,
      value: {
        loggedIn: false,
        account: null,
        config: { autoSync: true, encryption: { enabled: false, passphrase: null }, clientId: '' },
        lastSyncAt: null,
        lastRemoteAt: null,
        conflict: null,
        error: null,
        syncing: false,
      },
    }),
    startLogin: async () => ({
      ok: true,
      value: { userCode: 'UC', verificationUri: 'https://github.com/login/device', expiresIn: 900 },
    }),
    loginStatus: async () => ({ ok: true, value: { state: 'pending' } }),
    logout: async () => ({ ok: true, value: {} }),
    syncNow: async () => ({ ok: true, value: { result: 'no-change' } }),
    resolveConflict: async () => ({ ok: true, value: { result: 'pushed' } }),
    history: async () => ({ ok: true, value: [] }),
    restore: async () => ({ ok: true, value: { installed: [] } }),
    getConfig: async () => ({
      ok: true,
      value: { autoSync: true, encryption: { enabled: false, passphrase: null }, clientId: '' },
    }),
    setConfig: async () => ({
      ok: true,
      value: { autoSync: true, encryption: { enabled: false, passphrase: null }, clientId: '' },
    }),
    ...over,
  }
  return base
}

describe('createCardModel', () => {
  it('初始快照 + 轮询 status', async () => {
    vi.useFakeTimers()
    try {
      const status = vi.fn(api().status)
      const model = createCardModel(api({ status }), { pollMs: 1000 })
      const snap0 = model.getSnapshot()
      expect(snap0.status).toBeNull()
      await vi.advanceTimersByTimeAsync(1000)
      expect(status).toHaveBeenCalled()
      expect(model.getSnapshot().status).not.toBeNull()
      model.dispose()
    } finally {
      vi.useRealTimers()
    }
  })
  it('startLogin → authorizing 态（userCode/verificationUri 入快照）', async () => {
    const model = createCardModel(api(), { pollMs: 0 })
    const p = model.actions.startLogin()
    expect(model.getSnapshot().login.state).toBe('authorizing')
    await p
    const snap = model.getSnapshot()
    expect(snap.login.state).toBe('authorizing')
    expect(snap.login.userCode).toBe('UC')
    model.dispose()
  })
  it('resolveConflict → 调用 API 后刷新', async () => {
    const resolveConflict = vi.fn(api().resolveConflict)
    const model = createCardModel(api({ resolveConflict }), { pollMs: 0 })
    await model.actions.resolveConflict('local')
    expect(resolveConflict).toHaveBeenCalledWith('local')
    model.dispose()
  })
  it('restore 结果 → installResult 快照', async () => {
    const model = createCardModel(
      api({
        restore: async () => ({
          ok: true,
          value: { installed: [{ spec: 'a', ok: false, error: 'x' }] },
        }),
      }),
      { pollMs: 0 },
    )
    await model.actions.restore('v1')
    expect(model.getSnapshot().installResult).toEqual({ installed: 0, failed: 1 })
    model.dispose()
  })
  it('dispose 后 pollLogin 停止', async () => {
    vi.useFakeTimers()
    try {
      const loginStatus = vi.fn<SyncApi['loginStatus']>(async () => ({
        ok: true,
        value: { state: 'pending' as const },
      }))
      const model = createCardModel(api({ loginStatus }), { pollMs: 0 })
      await model.actions.startLogin()
      model.dispose()
      const callsAfterDispose = loginStatus.mock.calls.length
      await vi.advanceTimersByTimeAsync(10000)
      expect(loginStatus.mock.calls.length).toBe(callsAfterDispose)
    } finally {
      vi.useRealTimers()
    }
  })
  it('convertToPlain → 以 oldPassphrase 调用 setConfig 并刷新、关闭弹层', async () => {
    const setConfig = vi.fn<SyncApi['setConfig']>(async () => ({
      ok: true,
      value: { autoSync: true, encryption: { enabled: false, passphrase: null }, clientId: '' },
    }))
    const model = createCardModel(api({ setConfig }), { pollMs: 0 })
    model.actions.setPassphraseConvertPrompt(true)
    await model.actions.convertToPlain('secret')
    expect(setConfig).toHaveBeenCalledWith(
      { encryption: { enabled: false, passphrase: null } },
      'secret',
    )
    expect(model.getSnapshot().passphraseConvertPrompt).toBe(false)
    expect(model.getSnapshot().passphraseInput).toBe('')
    model.dispose()
  })
  it('setPassphraseConvertPrompt 切换快照', async () => {
    const model = createCardModel(api(), { pollMs: 0 })
    expect(model.getSnapshot().passphraseConvertPrompt).toBe(false)
    model.actions.setPassphraseConvertPrompt(true)
    expect(model.getSnapshot().passphraseConvertPrompt).toBe(true)
    model.actions.setPassphraseConvertPrompt(false)
    expect(model.getSnapshot().passphraseConvertPrompt).toBe(false)
    model.dispose()
  })
})
