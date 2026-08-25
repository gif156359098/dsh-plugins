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
  it('retryLogin → 重置 login 态后重新 startLogin（登录失败后可重试）', async () => {
    const startLogin = vi.fn<SyncApi['startLogin']>()
    startLogin
      .mockResolvedValueOnce({ ok: false, error: { code: 'boom', message: 'boom' } })
      .mockResolvedValueOnce({
        ok: true,
        value: {
          userCode: 'UC',
          verificationUri: 'https://github.com/login/device',
          expiresIn: 900,
        },
      })
    const model = createCardModel(api({ startLogin }), { pollMs: 0 })
    await model.actions.startLogin()
    expect(model.getSnapshot().login.state).toBe('failed')
    await model.actions.retryLogin()
    expect(startLogin).toHaveBeenCalledTimes(2)
    expect(model.getSnapshot().login.state).toBe('authorizing')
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
  it('restore 失败 → errorMessage 记录，login.state 不被污染为 failed', async () => {
    const model = createCardModel(
      api({
        restore: async () => ({ ok: false, error: { code: 'internal', message: '口令错误' } }),
      }),
      { pollMs: 0 },
    )
    await model.actions.restore('v1', 'wrong')
    const snap = model.getSnapshot()
    expect(snap.errorMessage).toBe('口令错误')
    // 账号区保持 idle，不能把还原失败渲染成授权失败
    expect(snap.login.state).toBe('idle')
    model.dispose()
  })
  it('restore 成功 → errorMessage 清空', async () => {
    const restore = vi.fn<SyncApi['restore']>()
    restore
      .mockResolvedValueOnce({ ok: false, error: { code: 'internal', message: '口令错误' } })
      .mockResolvedValueOnce({ ok: true, value: { installed: [] } })
    const model = createCardModel(api({ restore }), { pollMs: 0 })
    await model.actions.restore('v1', 'wrong')
    expect(model.getSnapshot().errorMessage).toBe('口令错误')
    await model.actions.restore('v1', 'secret')
    expect(model.getSnapshot().errorMessage).toBeNull()
    model.dispose()
  })
  it('关闭口令弹层（setPassphrasePrompt(null)）→ errorMessage 清空', async () => {
    const restore = vi.fn<SyncApi['restore']>(async () => ({
      ok: false,
      error: { code: 'internal', message: '口令错误' },
    }))
    const model = createCardModel(api({ restore }), { pollMs: 0 })
    model.actions.setPassphrasePrompt('v1')
    await model.actions.restore('v1', 'wrong')
    expect(model.getSnapshot().errorMessage).toBe('口令错误')
    model.actions.setPassphrasePrompt(null)
    expect(model.getSnapshot().errorMessage).toBeNull()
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
