import { useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react'
import type { ReactNode } from 'react'
import {
  Button,
  IconCopyOutlineRegular,
  IconRightUpOutlineRegular,
  Input,
  Modal,
  StateDot,
  Switch,
  Tag,
} from '@deepseek-ai/dsh-client-ui-primitives'
import type { StateDotState } from '@deepseek-ai/dsh-client-ui-primitives'
import type { PluginConfigViewProps } from '@deepseek-ai/dsh-client-ui-plugin-manager/client'
import type { SyncApi } from './api.js'
import { createCardModel } from './card-model.js'
import styles from './sync-panel.module.css'

export interface SyncPanelProps extends Omit<PluginConfigViewProps, 'view'> {
  /**
   * 页面索取的视图（官方 `PluginConfigViewProps`）：`plugins.bundle.config` 只索取
   * `page`（管理台本体）；`summary` 是页面自绘标题下的那一行，本组件不输出。
   */
  view?: PluginConfigViewProps['view']
  /** Injected：fetch-backed sync API。 */
  api: SyncApi
  /** Injected：locale 绑定（key → 文案，{param} 替换）。 */
  t: (key: string, params?: Record<string, string>) => string
  /** Injected：活动 locale（时间格式化跟随 DSH 语言而非浏览器）。 */
  locale?: 'zh' | 'en'
}

/** 时间格式化：跟随 DSH 语言而非浏览器语言（locale 缺省时用浏览器默认）。 */
function formatTime(iso: string | null, fallback: string, locale?: 'zh' | 'en'): string {
  if (iso === null) return fallback
  const d = new Date(iso)
  if (Number.isNaN(d.getTime())) return iso
  return d.toLocaleString(locale === 'zh' ? 'zh-CN' : undefined)
}

/**
 * 头部状态点语义（官方 StateDot 的五态）：冲突或出错 → error；请求进行中 →
 * ongoing；曾成功同步 → done；其余（未登录/从未同步）→ idle。
 */
function dotStateOf(
  conflict: boolean,
  error: boolean,
  running: boolean,
  synced: boolean,
): StateDotState {
  if (conflict || error) return 'error'
  if (running) return 'ongoing'
  if (synced) return 'done'
  return 'idle'
}

/**
 * 弹层壳：外观与语义来自官方 primitives 的 Modal（内容 portal 到 document.body、
 * 遮罩点击与 Esc 关闭、role=dialog + aria-modal + aria-label）。
 *
 * 官方 Modal 不做焦点管理，故这里补三件它没做的事：
 * - 打开时聚焦对话框，关闭（卸载）时把焦点还原到打开前的元素；
 * - Tab 在对话框内循环（含官方自绘的关闭按钮），不逃逸到背景页面。
 *
 * busy（请求进行中）时把 onClose 换成 no-op：官方 Modal 的 Esc 与遮罩点击都走同一个
 * onClose，一处即可同时禁用两者。
 */
function SyncModal({
  title,
  description,
  closeLabel,
  busy,
  onClose,
  footer,
  children,
}: {
  title: string
  description: string
  closeLabel: string
  busy: boolean
  onClose: () => void
  footer: ReactNode
  children?: ReactNode
}) {
  const boxRef = useRef<HTMLDivElement>(null)
  // 打开前的活动元素：关闭（卸载）时还原焦点，键盘用户不丢失位置
  const restoreRef = useRef<HTMLElement | null>(null)

  useEffect(() => {
    restoreRef.current =
      document.activeElement instanceof HTMLElement ? document.activeElement : null
    const dialog = boxRef.current?.closest<HTMLElement>('[role="dialog"]') ?? null
    dialog?.setAttribute('tabindex', '-1')
    dialog?.focus()
    return () => {
      restoreRef.current?.focus()
      restoreRef.current = null
    }
  }, [])

  // Tab 焦点陷阱（在对话框内循环，不逃逸到背景页面）
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent): void => {
      if (e.key !== 'Tab') return
      const dialog = boxRef.current?.closest<HTMLElement>('[role="dialog"]') ?? null
      if (dialog === null) return
      const focusables = dialog.querySelectorAll<HTMLElement>(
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
  }, [])

  return (
    <Modal
      open
      title={title}
      description={description}
      closeLabel={closeLabel}
      onClose={busy ? () => {} : onClose}
      footer={footer}
    >
      <div ref={boxRef} className={styles.modalBody}>
        {children}
      </div>
    </Modal>
  )
}

/**
 * dsh-settings-sync 的同步管理台，注册在侧栏「插件」页的 `plugins.bundle.config`，
 * 渲染在该组合包详情页的「描述」与「包含的组件」之间：
 * 登录区 / 同步状态区 / 冲突区 / 历史区 / 安装结果区。
 * 页面自己已绘制包名与描述，这里不再自绘页面标题。
 */
export function SyncPanel({ view, api, t, locale }: SyncPanelProps) {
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

  // 组合包配置只被索取 page 视图；summary 由页面自绘的标题承担，这里保持无输出
  if (view === 'summary') return null

  // 头部状态：最近同步时间（有云端时间时并列），文本随 DSH 语言
  const remoteStatus =
    st !== null && st.lastRemoteAt !== null
      ? t('sync.remote', { time: formatTime(st.lastRemoteAt, '', locale) })
      : null
  const dotState = dotStateOf(
    conflict !== null,
    st?.error !== null && st?.error !== undefined,
    snapshot.busy || st?.syncing === true,
    st?.lastSyncAt !== null && st?.lastSyncAt !== undefined,
  )

  return (
    <div className={styles.section}>
      {/* 操作区标题行（官方 sectionHead 同构：14px/500 标题 + 12px secondary 状态 +
          右侧动作）。页面自己已绘制包名与描述，这里不再自绘页面标题。 */}
      <div className={styles.head}>
        <h2 className={styles.title}>{t('nav')}</h2>
        <span className={styles.status}>
          <StateDot state={dotState} />
          {st === null
            ? t('sync.never')
            : t('sync.lastSync', { time: formatTime(st.lastSyncAt, t('sync.never'), locale) })}
          {remoteStatus !== null && ` · ${remoteStatus}`}
        </span>
        {conflict !== null && <Tag tone="danger">{t('conflict.title')}</Tag>}
        <span className={styles.headFill} />
        <Button
          variant="primary"
          size="sm"
          onClick={() => void model.actions.syncNow()}
          disabled={snapshot.busy || !loggedIn}
        >
          {snapshot.busy ? t('common.busy') : t('sync.syncNow')}
        </Button>
      </div>

      {/* 登录区 */}
      <div className={styles.group}>
        <span className={styles.groupLabel}>{t('login.title')}</span>
        {snapshot.login.state === 'authorizing' && snapshot.login.userCode !== undefined ? (
          <div className={styles.field}>
            <div className={styles.fieldHead}>
              <span className={styles.label}>{t('login.deviceTitle')}</span>
            </div>
            <p className={styles.hint}>{t('login.deviceStep')}</p>
            <p className={styles.deviceCode} role="status">
              {snapshot.login.userCode}
            </p>
            <p className={styles.hint}>{t('login.waiting')}</p>
            <div className={styles.actions}>
              <a
                className={styles.link}
                href={snapshot.login.verificationUri}
                target="_blank"
                rel="noreferrer"
              >
                {t('login.openVerification')}
                <IconRightUpOutlineRegular size={14} />
              </a>
              <Button
                variant="ghost"
                size="sm"
                icon={<IconCopyOutlineRegular size={14} />}
                onClick={() => void copy(snapshot.login.userCode ?? '')}
              >
                {copyOk ? t('login.copied') : t('login.copyCode')}
              </Button>
            </div>
          </div>
        ) : snapshot.login.state === 'failed' ? (
          <div className={styles.field}>
            <p className={styles.failed} role="alert">
              {t('login.failed', { error: snapshot.login.error ?? '' })}
            </p>
            <div className={styles.actions}>
              <Button
                variant="primary"
                size="sm"
                onClick={() => void model.actions.retryLogin()}
                disabled={snapshot.busy}
              >
                {snapshot.busy ? t('common.busy') : t('login.retry')}
              </Button>
            </div>
          </div>
        ) : loggedIn ? (
          <div className={styles.row}>
            <span className={styles.account}>
              {t('login.loggedInAs', { login: st?.account ?? '' })}
            </span>
            <Button
              variant="ghost"
              size="sm"
              onClick={() => void model.actions.logout()}
              disabled={snapshot.busy}
            >
              {t('login.logout')}
            </Button>
          </div>
        ) : (
          <>
            <div className={styles.field}>
              <div className={styles.fieldHead}>
                <label className={styles.label} htmlFor="dss-client-id">
                  {t('login.clientIdLabel')}
                </label>
              </div>
              <Input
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
              {cfg !== null && cfg.clientId === '' && (
                <p className={styles.hint}>{t('login.clientIdMissing')}</p>
              )}
            </div>
            <div className={styles.actions}>
              <a
                className={styles.link}
                href="https://github.com/settings/developers"
                target="_blank"
                rel="noreferrer"
              >
                {t('login.openRegister')}
                <IconRightUpOutlineRegular size={14} />
              </a>
              <Button
                variant="primary"
                size="sm"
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
              </Button>
            </div>
          </>
        )}
      </div>

      {/* 同步状态区 */}
      <div className={styles.group}>
        <span className={styles.groupLabel}>{t('sync.title')}</span>
        <div className={styles.field}>
          <div className={styles.fieldHead}>
            <span className={styles.label}>{t('sync.autoSync')}</span>
          </div>
          <Switch
            checked={cfg?.autoSync ?? true}
            label={t('sync.autoSync')}
            disabled={snapshot.busy || !loggedIn}
            onChange={(next) => void model.actions.setAutoSync(next)}
          />
        </div>
        <div className={styles.field}>
          <div className={styles.fieldHead}>
            <span className={styles.label}>{t('sync.encryption')}</span>
            <Tag tone={cfg?.encryption.enabled === true ? 'success' : 'outline'}>
              {cfg?.encryption.enabled === true ? t('sync.encryptionOn') : t('sync.encryptionOff')}
            </Tag>
          </div>
          {cfg?.encryption.enabled === true ? (
            <div className={styles.actions}>
              <Button
                variant="ghost"
                size="sm"
                className={styles.danger}
                onClick={() => model.actions.setPassphraseConvertPrompt(true)}
                disabled={snapshot.busy}
              >
                {t('sync.clearPassphrase')}
              </Button>
            </div>
          ) : (
            <div className={styles.actions}>
              <Input
                id="dss-passphrase"
                className={styles.input}
                type="password"
                value={snapshot.passphraseInput}
                placeholder={t('sync.passphrasePlaceholder')}
                onChange={(e) => model.actions.setPassphraseInput(e.target.value)}
              />
              <Button
                variant="ghost"
                size="sm"
                onClick={() =>
                  void model.actions.setPassphrase(
                    snapshot.passphraseInput === '' ? null : snapshot.passphraseInput,
                  )
                }
                disabled={snapshot.busy}
              >
                {t('sync.savePassphrase')}
              </Button>
            </div>
          )}
          <p className={styles.hint}>{t('sync.encryptionHint')}</p>
        </div>
        {st?.error !== null && st?.error !== undefined && (
          <div className={styles.field}>
            <p className={styles.failed} role="status">
              {t('sync.error', { message: st.error ?? '' })}
            </p>
          </div>
        )}
      </div>

      {/* 冲突区 */}
      {conflict !== null && (
        <div className={styles.group}>
          <span className={styles.groupLabel}>{t('conflict.title')}</span>
          <div className={styles.field}>
            <p className={styles.failed} role="alert">
              {t('conflict.desc', {
                localAt: formatTime(conflict.localAt, '', locale),
                remoteAt: formatTime(conflict.remoteAt, '', locale),
              })}
            </p>
            <div className={styles.actions}>
              <Button
                variant="outline"
                size="sm"
                onClick={() => void model.actions.resolveConflict('local')}
                disabled={snapshot.busy}
              >
                {snapshot.busy ? t('common.busy') : t('conflict.useLocal')}
              </Button>
              <Button
                variant="outline"
                size="sm"
                onClick={() => void model.actions.resolveConflict('remote')}
                disabled={snapshot.busy}
              >
                {snapshot.busy ? t('common.busy') : t('conflict.useRemote')}
              </Button>
            </div>
          </div>
        </div>
      )}

      {/* 历史区 */}
      <div className={styles.group}>
        <span className={styles.groupLabel}>{t('history.title')}</span>
        {history.length === 0 ? (
          <p className={styles.muted}>{t('history.empty')}</p>
        ) : (
          history.slice(0, 20).map((h) => (
            <div className={styles.row} key={h.version}>
              <span className={styles.muted}>
                {formatTime(h.committedAt, h.committedAt, locale)}
              </span>
              <Button
                variant="ghost"
                size="sm"
                className={styles.danger}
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
              </Button>
            </div>
          ))
        )}
      </div>

      {/* 口令弹层（还原加密版本）：失败时保持打开并显示错误，成功时由模型关闭 */}
      {snapshot.passphrasePrompt !== null && (
        <SyncModal
          title={t('sync.passphraseLabel')}
          description={t('history.passphrasePrompt')}
          closeLabel={t('common.close')}
          busy={snapshot.busy}
          onClose={() => model.actions.setPassphrasePrompt(null)}
          footer={
            <>
              <Button variant="outline" onClick={() => model.actions.setPassphrasePrompt(null)}>
                {t('common.close')}
              </Button>
              <Button
                variant="ghost"
                className={styles.danger}
                disabled={snapshot.passphraseInput === '' || snapshot.busy}
                onClick={() => {
                  const v = snapshot.passphrasePrompt
                  if (v === null) return
                  void model.actions.restore(v, snapshot.passphraseInput)
                }}
              >
                {snapshot.busy ? t('common.busy') : t('history.restore')}
              </Button>
            </>
          }
        >
          <Input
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
        </SyncModal>
      )}

      {/* 还原确认弹层（明文版本） */}
      {confirmRestore !== null && (
        <SyncModal
          title={t('history.restore')}
          description={t('history.restoreConfirm', { time: confirmRestore.time })}
          closeLabel={t('common.close')}
          busy={snapshot.busy}
          onClose={() => setConfirmRestore(null)}
          footer={
            <>
              <Button variant="outline" onClick={() => setConfirmRestore(null)}>
                {t('common.close')}
              </Button>
              <Button
                variant="ghost"
                className={styles.danger}
                disabled={snapshot.busy}
                onClick={() => {
                  void model.actions.restore(confirmRestore.version)
                  setConfirmRestore(null)
                }}
              >
                {snapshot.busy ? t('common.busy') : t('history.restore')}
              </Button>
            </>
          }
        />
      )}

      {/* 口令转换确认弹层（清除加密口令 → 输入当前口令转明文） */}
      {snapshot.passphraseConvertPrompt && (
        <SyncModal
          title={t('sync.encryption')}
          description={t('sync.convertHint')}
          closeLabel={t('common.close')}
          busy={snapshot.busy}
          onClose={() => model.actions.setPassphraseConvertPrompt(false)}
          footer={
            <>
              <Button
                variant="outline"
                onClick={() => model.actions.setPassphraseConvertPrompt(false)}
              >
                {t('common.close')}
              </Button>
              <Button
                variant="ghost"
                className={styles.danger}
                disabled={snapshot.passphraseInput === '' || snapshot.busy}
                onClick={() => void model.actions.convertToPlain(snapshot.passphraseInput)}
              >
                {snapshot.busy ? t('common.busy') : t('sync.convertConfirm')}
              </Button>
            </>
          }
        >
          <Input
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
        </SyncModal>
      )}

      {/* 安装结果区 */}
      {snapshot.installResult !== null && (
        <div className={styles.result} role="status">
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
              <Button
                variant="ghost"
                size="sm"
                icon={<IconCopyOutlineRegular size={14} />}
                onClick={() =>
                  void copy(snapshot.failedSpecs.map((s) => s.split(' (')[0]).join('\n'))
                }
              >
                {copyOk ? t('install.copied') : t('install.copyCommands')}
              </Button>
            </>
          )}
        </div>
      )}
    </div>
  )
}
