import { useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react'
import type { SyncApi } from './api.js'
import { createCardModel } from './card-model.js'
import { ensureCardStyles } from './card-styles.js'

ensureCardStyles()

export interface SyncSectionProps {
  /** Owner share（SettingsSectionOwnerProps）：关闭设置弹窗。 */
  close: () => void
  /** Injected：fetch-backed sync API。 */
  api: SyncApi
  /** Injected：locale 绑定（key → 文案，{param} 替换）。 */
  t: (key: string, params?: Record<string, string>) => string
}

/** 页面标题（设置弹窗侧边栏导航同款 heading）。 */
function formatTime(iso: string | null, fallback: string): string {
  if (iso === null) return fallback
  const d = new Date(iso)
  if (Number.isNaN(d.getTime())) return iso
  return d.toLocaleString()
}

/**
 * dsh-settings-sync 设置页面（settings.section "设置同步"，order 17）：
 * 登录区 / 同步状态区 / 冲突区 / 历史区 / 安装结果区。
 */
export function SyncSection({ api, t }: SyncSectionProps) {
  const model = useMemo(() => createCardModel(api), [api])
  const snapshot = useSyncExternalStore(model.subscribe, model.getSnapshot)
  const [history, setHistory] = useState<{ version: string; committedAt: string }[]>([])
  const [copyOk, setCopyOk] = useState(false)
  const copyTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined)

  useEffect(() => {
    void model.actions.refresh()
    void model.actions.loadHistory().then(setHistory)
    return () => model.dispose()
  }, [model])

  const st = snapshot.status
  const cfg = snapshot.config
  const loggedIn = st?.loggedIn === true
  const conflict = st?.conflict ?? null

  const copy = async (text: string): Promise<void> => {
    if (navigator.clipboard === undefined) return
    try {
      await navigator.clipboard.writeText(text)
      setCopyOk(true)
      if (copyTimer.current !== undefined) clearTimeout(copyTimer.current)
      copyTimer.current = setTimeout(() => setCopyOk(false), 2000)
    } catch {
      /* 静默 */
    }
  }

  return (
    <div className="dss-section">
      <h2 className="dss-heading">{t('nav')}</h2>
      <p className="dss-intro">{t('intro')}</p>

      {/* 登录区 */}
      <span className="dss-groupLabel">{t('login.title')}</span>
      <div className="dss-loginBox">
        {snapshot.login.state === 'authorizing' && snapshot.login.userCode !== undefined ? (
          <>
            <p className="dss-deviceTitle">{t('login.deviceTitle')}</p>
            <p className="dss-deviceStep">{t('login.deviceStep')}</p>
            <p className="dss-deviceCode">{snapshot.login.userCode}</p>
            <div className="dss-row">
              <a
                className="dss-linkBtn"
                href={snapshot.login.verificationUri}
                target="_blank"
                rel="noreferrer"
              >
                {t('login.openVerification')}
              </a>
              <button
                type="button"
                className="dss-secondaryBtn"
                onClick={() => void copy(snapshot.login.userCode ?? '')}
              >
                {copyOk ? t('login.copied') : t('login.copyCode')}
              </button>
            </div>
            <p className="dss-waiting">{t('login.waiting')}</p>
          </>
        ) : snapshot.login.state === 'failed' ? (
          <>
            <p className="dss-failed" role="alert">
              {t('login.failed', { error: snapshot.login.error ?? '' })}
            </p>
            <div className="dss-row">
              <button
                type="button"
                className="dss-primaryBtn"
                onClick={() => void model.actions.retryLogin()}
                disabled={snapshot.busy}
              >
                {t('login.retry')}
              </button>
            </div>
          </>
        ) : loggedIn ? (
          <div className="dss-row">
            <span className="dss-account">
              {t('login.loggedInAs', { login: st?.account ?? '' })}
            </span>
            <button
              type="button"
              className="dss-secondaryBtn"
              onClick={() => void model.actions.logout()}
              disabled={snapshot.busy}
            >
              {t('login.logout')}
            </button>
          </div>
        ) : (
          <>
            {cfg !== null && cfg.clientId === '' && (
              <p className="dss-hint">{t('login.clientIdMissing')}</p>
            )}
            <div className="dss-row">
              <label className="dss-fieldLabel" htmlFor="dss-client-id">
                {t('login.clientIdLabel')}
              </label>
              <input
                id="dss-client-id"
                className="dss-input"
                value={cfg?.clientId ?? ''}
                placeholder={t('login.clientIdPlaceholder')}
                onChange={(e) => void model.actions.setClientId(e.target.value)}
              />
            </div>
            <div className="dss-row">
              <a
                className="dss-linkBtn"
                href="https://github.com/settings/developers"
                target="_blank"
                rel="noreferrer"
              >
                {t('login.openRegister')}
              </a>
              <button
                type="button"
                className="dss-primaryBtn"
                onClick={() => void model.actions.startLogin()}
                disabled={snapshot.busy || (cfg?.clientId ?? '') === ''}
              >
                {t('login.button')}
              </button>
            </div>
          </>
        )}
      </div>

      {/* 同步状态区 */}
      <span className="dss-groupLabel">{t('sync.title')}</span>
      <div className="dss-syncBox">
        <div className="dss-row">
          <span className="dss-muted">
            {st === null
              ? t('sync.never')
              : t('sync.lastSync', { time: formatTime(st.lastSyncAt, t('sync.never')) })}
            {st !== null &&
              st.lastRemoteAt !== null &&
              ` · ${t('sync.remote', { time: formatTime(st.lastRemoteAt, '') })}`}
          </span>
          <button
            type="button"
            className="dss-primaryBtn"
            onClick={() => void model.actions.syncNow()}
            disabled={snapshot.busy || !loggedIn}
          >
            {t('sync.syncNow')}
          </button>
        </div>
        <div className="dss-row">
          <label className="dss-fieldLabel" htmlFor="dss-autosync">
            {t('sync.autoSync')}
          </label>
          <input
            id="dss-autosync"
            type="checkbox"
            checked={cfg?.autoSync ?? true}
            onChange={(e) => void model.actions.setAutoSync(e.target.checked)}
            disabled={snapshot.busy || !loggedIn}
          />
        </div>
        <div className="dss-row">
          <span className="dss-fieldLabel">{t('sync.encryption')}</span>
          {cfg?.encryption.enabled === true ? (
            <button
              type="button"
              className="dss-linkBtn"
              onClick={() => model.actions.setPassphraseConvertPrompt(true)}
              disabled={snapshot.busy}
            >
              {t('sync.clearPassphrase')}
            </button>
          ) : (
            <>
              <input
                className="dss-input dss-passphrase"
                type="password"
                value={snapshot.passphraseInput}
                placeholder={t('sync.passphrasePlaceholder')}
                onChange={(e) => model.actions.setPassphraseInput(e.target.value)}
              />
              <button
                type="button"
                className="dss-secondaryBtn"
                onClick={() =>
                  void model.actions.setPassphrase(
                    snapshot.passphraseInput === '' ? null : snapshot.passphraseInput,
                  )
                }
                disabled={snapshot.busy}
              >
                {t('sync.savePassphrase')}
              </button>
            </>
          )}
        </div>
        <p className="dss-hint">{t('sync.encryptionHint')}</p>
        {st?.error !== null && st?.error !== undefined && (
          <p className="dss-failed" role="status">
            {t('sync.error', { message: st.error ?? '' })}
          </p>
        )}
      </div>

      {/* 冲突区 */}
      {conflict !== null && (
        <>
          <span className="dss-groupLabel">{t('conflict.title')}</span>
          <div className="dss-conflictBox">
            <p className="dss-failed" role="alert">
              {t('conflict.desc', {
                localAt: formatTime(conflict.localAt, ''),
                remoteAt: formatTime(conflict.remoteAt, ''),
              })}
            </p>
            <div className="dss-row">
              <button
                type="button"
                className="dss-primaryBtn"
                onClick={() => void model.actions.resolveConflict('local')}
                disabled={snapshot.busy}
              >
                {t('conflict.useLocal')}
              </button>
              <button
                type="button"
                className="dss-primaryBtn"
                onClick={() => void model.actions.resolveConflict('remote')}
                disabled={snapshot.busy}
              >
                {t('conflict.useRemote')}
              </button>
            </div>
          </div>
        </>
      )}

      {/* 历史区 */}
      <span className="dss-groupLabel">{t('history.title')}</span>
      <div className="dss-historyBox">
        {history.length === 0 ? (
          <p className="dss-muted">{t('history.empty')}</p>
        ) : (
          history.slice(0, 20).map((h) => (
            <div className="dss-row dss-historyRow" key={h.version}>
              <span className="dss-muted">{formatTime(h.committedAt, h.committedAt)}</span>
              <button
                type="button"
                className="dss-linkBtn"
                disabled={snapshot.busy}
                onClick={() => {
                  if (cfg?.encryption.enabled === true) {
                    model.actions.setPassphrasePrompt(h.version)
                  } else {
                    void model.actions.restore(h.version)
                  }
                }}
              >
                {t('history.restore')}
              </button>
            </div>
          ))
        )}
      </div>

      {/* 口令确认弹层（还原加密版本） */}
      {snapshot.passphrasePrompt !== null && (
        <div className="dss-modal">
          <div className="dss-modalBox">
            <p>{t('history.passphrasePrompt')}</p>
            <input
              className="dss-input"
              type="password"
              value={snapshot.passphraseInput}
              onChange={(e) => model.actions.setPassphraseInput(e.target.value)}
            />
            {snapshot.errorMessage !== null && (
              <p className="dss-failed" role="alert">
                {t('sync.restoreError', { message: snapshot.errorMessage })}
              </p>
            )}
            <div className="dss-row">
              <button
                type="button"
                className="dss-primaryBtn"
                disabled={snapshot.passphraseInput === '' || snapshot.busy}
                onClick={() => {
                  const v = snapshot.passphrasePrompt
                  if (v === null) return
                  // 不预先关闭弹层：失败时保持打开并显示错误，成功时由模型关闭
                  void model.actions.restore(v, snapshot.passphraseInput)
                }}
              >
                {t('history.restore')}
              </button>
              <button
                type="button"
                className="dss-secondaryBtn"
                onClick={() => model.actions.setPassphrasePrompt(null)}
              >
                {t('common.close')}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* 口令转换确认弹层（清除加密口令 → 输入当前口令转明文） */}
      {snapshot.passphraseConvertPrompt && (
        <div className="dss-modal">
          <div className="dss-modalBox">
            <p>{t('sync.convertHint')}</p>
            <input
              className="dss-input"
              type="password"
              value={snapshot.passphraseInput}
              onChange={(e) => model.actions.setPassphraseInput(e.target.value)}
            />
            {snapshot.errorMessage !== null && (
              <p className="dss-failed" role="alert">
                {t('sync.restoreError', { message: snapshot.errorMessage })}
              </p>
            )}
            <div className="dss-row">
              <button
                type="button"
                className="dss-primaryBtn"
                disabled={snapshot.passphraseInput === '' || snapshot.busy}
                onClick={() => void model.actions.convertToPlain(snapshot.passphraseInput)}
              >
                {t('sync.convertConfirm')}
              </button>
              <button
                type="button"
                className="dss-secondaryBtn"
                onClick={() => model.actions.setPassphraseConvertPrompt(false)}
              >
                {t('common.close')}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* 安装结果区 */}
      {snapshot.installResult !== null && (
        <div className="dss-installBox">
          <p className="dss-ok">
            {t('history.restoreDone', {
              installed: String(snapshot.installResult.installed),
              failed: String(snapshot.installResult.failed),
            })}
          </p>
          {snapshot.failedSpecs.length > 0 && (
            <>
              <p className="dss-failed">{t('install.failedTitle')}</p>
              <pre className="dss-pre">{snapshot.failedSpecs.join('\n')}</pre>
              <button
                type="button"
                className="dss-secondaryBtn"
                onClick={() =>
                  void copy(snapshot.failedSpecs.map((s) => s.split(' (')[0]).join('\n'))
                }
              >
                {copyOk ? t('install.copied') : t('install.copyCommands')}
              </button>
            </>
          )}
        </div>
      )}
    </div>
  )
}
