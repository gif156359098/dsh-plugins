import { useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react'
import type { ReactNode } from 'react'
import type { SyncApi } from './api.js'
import { createCardModel } from './card-model.js'
import styles from './card.module.css'

export interface SyncSectionProps {
  /** Owner share（SettingsSectionOwnerProps）：关闭设置弹窗。 */
  close: () => void
  /** Injected：fetch-backed sync API。 */
  api: SyncApi
  /** Injected：locale 绑定（key → 文案，{param} 替换）。 */
  t: (key: string, params?: Record<string, string>) => string
  /** Injected：活动 locale（时间格式化跟随 DSH 语言而非浏览器）。 */
  locale?: 'zh' | 'en'
}

/** 页面标题（设置弹窗侧边栏导航同款 heading）。 */
function formatTime(iso: string | null, fallback: string, locale?: 'zh' | 'en'): string {
  if (iso === null) return fallback
  const d = new Date(iso)
  if (Number.isNaN(d.getTime())) return iso
  return d.toLocaleString(locale === 'zh' ? 'zh-CN' : undefined)
}

/**
 * 口令/确认弹层壳：遮罩 + 居中容器 + 焦点管理（打开聚焦容器、Tab 陷阱、
 * Esc/遮罩点击关闭——busy 时禁用、关闭还原焦点）。口令输入弹层与确认弹层共用。
 */
function SyncModal({
  label,
  busy,
  onClose,
  children,
}: {
  label: string
  busy: boolean
  onClose: () => void
  children: ReactNode
}) {
  const boxRef = useRef<HTMLDivElement>(null)
  // 打开前的活动元素：关闭（卸载）时还原焦点，键盘用户不丢失位置
  const restoreRef = useRef<HTMLElement | null>(null)

  useEffect(() => {
    restoreRef.current =
      document.activeElement instanceof HTMLElement ? document.activeElement : null
    boxRef.current?.focus()
    return () => {
      restoreRef.current?.focus()
      restoreRef.current = null
    }
  }, [])

  // Esc 关闭 + Tab 焦点陷阱（弹窗内循环，不逃逸到背景页面）
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent): void => {
      if (e.key === 'Escape' && !busy) {
        onClose()
        return
      }
      if (e.key !== 'Tab') return
      const box = boxRef.current
      if (box === null) return
      const focusables = box.querySelectorAll<HTMLElement>(
        'a[href], button:not(:disabled), input:not(:disabled), select:not(:disabled), textarea:not(:disabled), [tabindex]:not([tabindex="-1"])',
      )
      if (focusables.length === 0) return
      const first = focusables[0]
      const last = focusables[focusables.length - 1]
      if (e.shiftKey && document.activeElement === first) {
        e.preventDefault()
        last.focus()
      } else if (!e.shiftKey && document.activeElement === last) {
        e.preventDefault()
        first.focus()
      }
    }
    document.addEventListener('keydown', onKeyDown)
    return () => document.removeEventListener('keydown', onKeyDown)
  }, [busy, onClose])

  return (
    <div
      className={styles.modal}
      role="presentation"
      onClick={() => {
        if (!busy) onClose()
      }}
    >
      <div
        ref={boxRef}
        className={styles.modalBox}
        role="dialog"
        aria-modal="true"
        aria-label={label}
        tabIndex={-1}
        onClick={(e) => e.stopPropagation()}
      >
        {children}
      </div>
    </div>
  )
}

/**
 * dsh-settings-sync 设置页面（settings.section "设置同步"，order 17）：
 * 登录区 / 同步状态区 / 冲突区 / 历史区 / 安装结果区。
 */
export function SyncSection({ api, t, locale }: SyncSectionProps) {
  const model = useMemo(() => createCardModel(api), [api])
  const snapshot = useSyncExternalStore(model.subscribe, model.getSnapshot)
  const [history, setHistory] = useState<{ version: string; committedAt: string }[]>([])
  const [copyOk, setCopyOk] = useState(false)
  const copyTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined)
  // Client ID 本地暂存：失焦/登录时才提交，避免每敲一键一次 PUT（请求风暴 + busy 闪烁）
  const [clientIdDraft, setClientIdDraft] = useState<string | null>(null)
  // 明文版本还原的二次确认（加密版本走口令弹层，隐式确认）
  const [confirmRestore, setConfirmRestore] = useState<{ version: string; time: string } | null>(
    null,
  )

  useEffect(() => {
    void model.actions.refresh()
    void model.actions.loadHistory().then(setHistory)
    return () => model.dispose()
  }, [model])

  const st = snapshot.status
  const cfg = snapshot.config
  const loggedIn = st?.loggedIn === true
  const conflict = st?.conflict ?? null

  const clientId = clientIdDraft ?? cfg?.clientId ?? ''
  const clientIdDirty = clientIdDraft !== null && clientIdDraft !== cfg?.clientId
  const commitClientId = async (): Promise<void> => {
    if (clientIdDirty) await model.actions.setClientId(clientIdDraft)
  }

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
    <div className={styles.section}>
      <h2 className={styles.heading}>{t('nav')}</h2>
      <p className={styles.intro}>{t('intro')}</p>

      {/* 登录区 */}
      <span className={styles.groupLabel}>{t('login.title')}</span>
      <div className={styles.loginBox}>
        {snapshot.login.state === 'authorizing' && snapshot.login.userCode !== undefined ? (
          <>
            <p className={styles.deviceTitle}>{t('login.deviceTitle')}</p>
            <p className={styles.deviceStep}>{t('login.deviceStep')}</p>
            <p className={styles.deviceCode} role="status">
              {snapshot.login.userCode}
            </p>
            <div className={styles.row}>
              <a
                className={styles.linkBtn}
                href={snapshot.login.verificationUri}
                target="_blank"
                rel="noreferrer"
              >
                {t('login.openVerification')}
              </a>
              <button
                type="button"
                className={styles.secondaryBtn}
                onClick={() => void copy(snapshot.login.userCode ?? '')}
              >
                {copyOk ? t('login.copied') : t('login.copyCode')}
              </button>
            </div>
            <p className={styles.waiting}>{t('login.waiting')}</p>
          </>
        ) : snapshot.login.state === 'failed' ? (
          <>
            <p className={styles.failed} role="alert">
              {t('login.failed', { error: snapshot.login.error ?? '' })}
            </p>
            <div className={styles.row}>
              <button
                type="button"
                className={styles.primaryBtn}
                onClick={() => void model.actions.retryLogin()}
                disabled={snapshot.busy}
              >
                {snapshot.busy ? t('common.busy') : t('login.retry')}
              </button>
            </div>
          </>
        ) : loggedIn ? (
          <div className={styles.row}>
            <span className={styles.account}>
              {t('login.loggedInAs', { login: st?.account ?? '' })}
            </span>
            <button
              type="button"
              className={styles.secondaryBtn}
              onClick={() => void model.actions.logout()}
              disabled={snapshot.busy}
            >
              {t('login.logout')}
            </button>
          </div>
        ) : (
          <>
            {cfg !== null && cfg.clientId === '' && (
              <p className={styles.hint}>{t('login.clientIdMissing')}</p>
            )}
            <div className={styles.row}>
              <label className={styles.fieldLabel} htmlFor="dss-client-id">
                {t('login.clientIdLabel')}
              </label>
              <input
                id="dss-client-id"
                className={styles.input}
                value={clientId}
                placeholder={t('login.clientIdPlaceholder')}
                onChange={(e) => setClientIdDraft(e.target.value)}
                onBlur={() => {
                  // 失焦提交一次（不逐键 PUT）
                  if (clientIdDirty) void model.actions.setClientId(clientIdDraft)
                }}
              />
            </div>
            <div className={styles.row}>
              <a
                className={styles.linkBtn}
                href="https://github.com/settings/developers"
                target="_blank"
                rel="noreferrer"
              >
                {t('login.openRegister')}
              </a>
              <button
                type="button"
                className={styles.primaryBtn}
                onClick={() => {
                  const start = async (): Promise<void> => {
                    await commitClientId()
                    await model.actions.startLogin()
                  }
                  void start()
                }}
                disabled={snapshot.busy || clientId === ''}
              >
                {snapshot.busy ? t('common.busy') : t('login.button')}
              </button>
            </div>
          </>
        )}
      </div>

      {/* 同步状态区 */}
      <span className={styles.groupLabel}>{t('sync.title')}</span>
      <div className={styles.syncBox}>
        <div className={styles.row}>
          <span className={styles.muted}>
            {st === null
              ? t('sync.never')
              : t('sync.lastSync', { time: formatTime(st.lastSyncAt, t('sync.never'), locale) })}
            {st !== null &&
              st.lastRemoteAt !== null &&
              ` · ${t('sync.remote', { time: formatTime(st.lastRemoteAt, '', locale) })}`}
          </span>
          <button
            type="button"
            className={styles.primaryBtn}
            onClick={() => void model.actions.syncNow()}
            disabled={snapshot.busy || !loggedIn}
          >
            {snapshot.busy ? t('common.busy') : t('sync.syncNow')}
          </button>
        </div>
        <div className={styles.row}>
          <label className={styles.fieldLabel} htmlFor="dss-autosync">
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
        <div className={styles.row}>
          <span className={styles.fieldLabel}>{t('sync.encryption')}</span>
          {cfg?.encryption.enabled === true ? (
            <button
              type="button"
              className={styles.linkBtn}
              onClick={() => model.actions.setPassphraseConvertPrompt(true)}
              disabled={snapshot.busy}
            >
              {t('sync.clearPassphrase')}
            </button>
          ) : (
            <>
              <input
                className={`${styles.input} ${styles.passphrase}`}
                type="password"
                value={snapshot.passphraseInput}
                placeholder={t('sync.passphrasePlaceholder')}
                onChange={(e) => model.actions.setPassphraseInput(e.target.value)}
              />
              <button
                type="button"
                className={styles.secondaryBtn}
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
        <p className={styles.hint}>{t('sync.encryptionHint')}</p>
        {st?.error !== null && st?.error !== undefined && (
          <p className={styles.failed} role="status">
            {t('sync.error', { message: st.error ?? '' })}
          </p>
        )}
      </div>

      {/* 冲突区 */}
      {conflict !== null && (
        <>
          <span className={styles.groupLabel}>{t('conflict.title')}</span>
          <div className={styles.conflictBox}>
            <p className={styles.failed} role="alert">
              {t('conflict.desc', {
                localAt: formatTime(conflict.localAt, '', locale),
                remoteAt: formatTime(conflict.remoteAt, '', locale),
              })}
            </p>
            <div className={styles.row}>
              <button
                type="button"
                className={styles.primaryBtn}
                onClick={() => void model.actions.resolveConflict('local')}
                disabled={snapshot.busy}
              >
                {snapshot.busy ? t('common.busy') : t('conflict.useLocal')}
              </button>
              <button
                type="button"
                className={styles.primaryBtn}
                onClick={() => void model.actions.resolveConflict('remote')}
                disabled={snapshot.busy}
              >
                {snapshot.busy ? t('common.busy') : t('conflict.useRemote')}
              </button>
            </div>
          </div>
        </>
      )}

      {/* 历史区 */}
      <span className={styles.groupLabel}>{t('history.title')}</span>
      <div className={styles.historyBox}>
        {history.length === 0 ? (
          <p className={styles.muted}>{t('history.empty')}</p>
        ) : (
          history.slice(0, 20).map((h) => (
            <div className={`${styles.row} ${styles.historyRow}`} key={h.version}>
              <span className={styles.muted}>
                {formatTime(h.committedAt, h.committedAt, locale)}
              </span>
              <button
                type="button"
                className={styles.linkBtn}
                disabled={snapshot.busy}
                onClick={() => {
                  if (cfg?.encryption.enabled === true) {
                    model.actions.setPassphrasePrompt(h.version)
                  } else {
                    // 明文版本：二次确认（还原会覆盖当前配置）
                    setConfirmRestore({
                      version: h.version,
                      time: formatTime(h.committedAt, h.committedAt, locale),
                    })
                  }
                }}
              >
                {snapshot.restoring !== null ? t('common.busy') : t('history.restore')}
              </button>
            </div>
          ))
        )}
      </div>

      {/* 口令确认弹层（还原加密版本） */}
      {snapshot.passphrasePrompt !== null && (
        <SyncModal
          label={t('sync.passphraseLabel')}
          busy={snapshot.busy}
          onClose={() => model.actions.setPassphrasePrompt(null)}
        >
          <p>{t('history.passphrasePrompt')}</p>
          <input
            className={styles.input}
            type="password"
            value={snapshot.passphraseInput}
            aria-label={t('sync.passphraseLabel')}
            onChange={(e) => model.actions.setPassphraseInput(e.target.value)}
          />
          {snapshot.errorMessage !== null && (
            <p className={styles.failed} role="alert">
              {t('sync.restoreError', { message: snapshot.errorMessage })}
            </p>
          )}
          <div className={styles.row}>
            <button
              type="button"
              className={styles.primaryBtn}
              disabled={snapshot.passphraseInput === '' || snapshot.busy}
              onClick={() => {
                const v = snapshot.passphrasePrompt
                if (v === null) return
                // 不预先关闭弹层：失败时保持打开并显示错误，成功时由模型关闭
                void model.actions.restore(v, snapshot.passphraseInput)
              }}
            >
              {snapshot.busy ? t('common.busy') : t('history.restore')}
            </button>
            <button
              type="button"
              className={styles.secondaryBtn}
              onClick={() => model.actions.setPassphrasePrompt(null)}
            >
              {t('common.close')}
            </button>
          </div>
        </SyncModal>
      )}

      {/* 还原确认弹层（明文版本） */}
      {confirmRestore !== null && (
        <SyncModal
          label={t('history.restore')}
          busy={snapshot.busy}
          onClose={() => setConfirmRestore(null)}
        >
          <p>{t('history.restoreConfirm', { time: confirmRestore.time })}</p>
          <div className={styles.row}>
            <button
              type="button"
              className={styles.primaryBtn}
              disabled={snapshot.busy}
              onClick={() => {
                void model.actions.restore(confirmRestore.version)
                setConfirmRestore(null)
              }}
            >
              {snapshot.busy ? t('common.busy') : t('history.restore')}
            </button>
            <button
              type="button"
              className={styles.secondaryBtn}
              onClick={() => setConfirmRestore(null)}
            >
              {t('common.close')}
            </button>
          </div>
        </SyncModal>
      )}

      {/* 口令转换确认弹层（清除加密口令 → 输入当前口令转明文） */}
      {snapshot.passphraseConvertPrompt && (
        <SyncModal
          label={t('sync.encryption')}
          busy={snapshot.busy}
          onClose={() => model.actions.setPassphraseConvertPrompt(false)}
        >
          <p>{t('sync.convertHint')}</p>
          <input
            className={styles.input}
            type="password"
            value={snapshot.passphraseInput}
            aria-label={t('sync.passphraseLabel')}
            onChange={(e) => model.actions.setPassphraseInput(e.target.value)}
          />
          {snapshot.errorMessage !== null && (
            <p className={styles.failed} role="alert">
              {t('sync.convertError', { message: snapshot.errorMessage })}
            </p>
          )}
          <div className={styles.row}>
            <button
              type="button"
              className={styles.primaryBtn}
              disabled={snapshot.passphraseInput === '' || snapshot.busy}
              onClick={() => void model.actions.convertToPlain(snapshot.passphraseInput)}
            >
              {snapshot.busy ? t('common.busy') : t('sync.convertConfirm')}
            </button>
            <button
              type="button"
              className={styles.secondaryBtn}
              onClick={() => model.actions.setPassphraseConvertPrompt(false)}
            >
              {t('common.close')}
            </button>
          </div>
        </SyncModal>
      )}

      {/* 安装结果区 */}
      {snapshot.installResult !== null && (
        <div className={styles.installBox} role="status">
          <p className={styles.ok}>
            {t('history.restoreDone', {
              installed: String(snapshot.installResult.installed),
              failed: String(snapshot.installResult.failed),
            })}
          </p>
          {snapshot.failedSpecs.length > 0 && (
            <>
              <p className={styles.failed}>{t('install.failedTitle')}</p>
              <pre className={styles.pre}>{snapshot.failedSpecs.join('\n')}</pre>
              <button
                type="button"
                className={styles.secondaryBtn}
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
