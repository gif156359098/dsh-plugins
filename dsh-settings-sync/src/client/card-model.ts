import type { SyncApi } from './api.js'
import type { SyncStatus } from '../sync-service.js'
import type { PluginConfig } from '../model.js'

export interface CardSnapshot {
  status: SyncStatus | null
  config: PluginConfig | null
  login: {
    state: 'idle' | 'authorizing' | 'success' | 'failed'
    userCode?: string
    verificationUri?: string
    error?: string
  }
  busy: boolean
  passphraseInput: string
  passphrasePrompt: string | null
  passphraseConvertPrompt: boolean
  restoring: string | null
  installResult: { installed: number; failed: number } | null
  failedSpecs: string[]
}

export interface CardModel {
  subscribe(fn: () => void): () => void
  getSnapshot(): CardSnapshot
  actions: {
    refresh(): Promise<void>
    startLogin(): Promise<void>
    pollLogin(): Promise<void>
    logout(): Promise<void>
    syncNow(): Promise<void>
    resolveConflict(choice: 'local' | 'remote'): Promise<void>
    loadHistory(): Promise<{ version: string; committedAt: string }[]>
    restore(version: string, passphrase?: string): Promise<void>
    setClientId(clientId: string): Promise<void>
    setAutoSync(enabled: boolean): Promise<void>
    setPassphrase(passphrase: string | null): Promise<void>
    clearPassphrase(): Promise<void>
    convertToPlain(passphrase: string): Promise<void>
    setPassphraseInput(value: string): void
    setPassphrasePrompt(version: string | null): void
    setPassphraseConvertPrompt(v: boolean): void
  }
  dispose(): void
}

const IDLE_LOGIN = { state: 'idle' as const }

export function createCardModel(api: SyncApi, opts: { pollMs?: number } = {}): CardModel {
  const pollMs = opts.pollMs ?? 5000
  let snapshot: CardSnapshot = {
    status: null,
    config: null,
    login: IDLE_LOGIN,
    busy: false,
    passphraseInput: '',
    passphrasePrompt: null,
    passphraseConvertPrompt: false,
    restoring: null,
    installResult: null,
    failedSpecs: [],
  }
  const listeners = new Set<() => void>()
  let timer: ReturnType<typeof setInterval> | undefined
  let pollingLogin = false
  let disposed = false

  const emit = (): void => {
    for (const fn of listeners) fn()
  }
  const patch = (p: Partial<CardSnapshot>): void => {
    snapshot = { ...snapshot, ...p }
    emit()
  }

  async function refresh(): Promise<void> {
    const [statusR, cfgR] = await Promise.all([api.status(), api.getConfig()])
    if (statusR.ok) patch({ status: statusR.value })
    if (cfgR.ok) patch({ config: cfgR.value })
  }

  function startPolling(): void {
    if (timer !== undefined) return
    timer = setInterval(() => void refresh(), pollMs)
  }

  async function pollLogin(): Promise<void> {
    if (pollingLogin || disposed) return
    pollingLogin = true
    try {
      for (;;) {
        if (disposed) return
        await new Promise((resolve) => setTimeout(resolve, 2000))
        if (disposed) return
        const r = await api.loginStatus()
        if (!r.ok) continue
        if (r.value.state === 'success') {
          patch({ login: { state: 'success' } })
          await refresh()
          return
        }
        if (r.value.state === 'failed') {
          patch({ login: { state: 'failed', error: r.value.error } })
          return
        }
      }
    } finally {
      pollingLogin = false
    }
  }

  startPolling()

  return {
    subscribe(fn) {
      listeners.add(fn)
      if (listeners.size === 1) startPolling()
      return () => {
        listeners.delete(fn)
        if (listeners.size === 0 && timer !== undefined) {
          clearInterval(timer)
          timer = undefined
        }
      }
    },
    getSnapshot: () => snapshot,
    dispose() {
      disposed = true
      if (timer !== undefined) clearInterval(timer)
      listeners.clear()
    },
    actions: {
      refresh,
      async startLogin() {
        patch({ busy: true, login: { state: 'authorizing' }, installResult: null, failedSpecs: [] })
        const r = await api.startLogin()
        if (r.ok) {
          patch({
            busy: false,
            login: {
              state: 'authorizing',
              userCode: r.value.userCode,
              verificationUri: r.value.verificationUri,
            },
          })
          void pollLogin()
        } else {
          patch({ busy: false, login: { state: 'failed', error: r.error.message } })
        }
      },
      pollLogin,
      async logout() {
        patch({ busy: true })
        await api.logout()
        patch({ busy: false, login: IDLE_LOGIN, status: null })
        await refresh()
      },
      async syncNow() {
        patch({ busy: true })
        await api.syncNow()
        patch({ busy: false })
        await refresh()
      },
      async resolveConflict(choice) {
        patch({ busy: true })
        await api.resolveConflict(choice)
        patch({ busy: false })
        await refresh()
      },
      async loadHistory() {
        const r = await api.history()
        return r.ok ? r.value : []
      },
      async restore(version, passphrase) {
        patch({ busy: true, restoring: version })
        const r = await api.restore(version, passphrase)
        if (r.ok) {
          const failed = r.value.installed.filter((i) => !i.ok)
          patch({
            busy: false,
            restoring: null,
            installResult: {
              installed: r.value.installed.length - failed.length,
              failed: failed.length,
            },
            failedSpecs: failed.map(
              (f) => `${f.spec}${f.error !== undefined ? ` (${f.error})` : ''}`,
            ),
          })
        } else {
          patch({
            busy: false,
            restoring: null,
            login: { ...snapshot.login, state: 'failed', error: r.error.message },
          })
        }
        await refresh()
      },
      async setClientId(clientId) {
        patch({ busy: true })
        const r = await api.setConfig({ clientId })
        if (r.ok) patch({ config: r.value })
        patch({ busy: false })
      },
      async setAutoSync(enabled) {
        patch({ busy: true })
        const r = await api.setConfig({ autoSync: enabled })
        if (r.ok) patch({ config: r.value })
        patch({ busy: false })
      },
      async setPassphrase(passphrase) {
        patch({ busy: true })
        const r = await api.setConfig({ encryption: { enabled: passphrase !== null, passphrase } })
        if (r.ok) patch({ config: r.value })
        patch({ busy: false, passphraseInput: '' })
      },
      async clearPassphrase() {
        patch({ busy: true })
        const r = await api.setConfig({ encryption: { enabled: false, passphrase: null } })
        if (r.ok) patch({ config: r.value })
        patch({ busy: false })
      },
      /** 加密 → 明文转换：以当前口令解密云端并明文推送（口令错 → 页面错误，配置不保存）。 */
      async convertToPlain(passphrase: string) {
        patch({ busy: true })
        const r = await api.setConfig(
          { encryption: { enabled: false, passphrase: null } },
          passphrase,
        )
        if (r.ok) patch({ config: r.value })
        patch({ busy: false, passphraseConvertPrompt: false, passphraseInput: '' })
      },
      setPassphraseInput(value) {
        patch({ passphraseInput: value })
      },
      setPassphrasePrompt(version) {
        patch({ passphrasePrompt: version })
      },
      setPassphraseConvertPrompt(v) {
        patch({ passphraseConvertPrompt: v, passphraseInput: '' })
      },
    },
  }
}
