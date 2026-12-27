/**
 * 短语管理对话框（官方 Modal 的可滚动消费者）。
 *
 * 职责：短语 CRUD、单条"即发"覆盖、候选转正/忽略、默认动作与提炼开关。
 * 参数类设置（长度上限/阈值/数量上限）仍在侧栏「插件」页的官方 SettingsForm。
 * 保存一次性 PUT /quick-phrases/config；关闭后由面板重新拉取。
 */
import { useEffect, useMemo, useState, useSyncExternalStore } from 'react'
import {
  Button,
  IconPlusOutlineRegular,
  IconTrashOutlineRegular,
  Input,
  Modal,
  SegmentedControl,
  Switch,
  Tag,
  Tooltip,
} from '@deepseek-ai/dsh-client-ui-primitives/client'
import type { ConfigForm } from '@deepseek-ai/dsh-client-ui-settings/client'
import type { MineCandidate, MiningData, Phrase, PhraseAction } from '../data.js'
import { getConfig, mine, putConfig, type QuickPhrasesPayload } from './config-api.js'
import { DEFAULT_SETTINGS } from './settings.js'
import styles from './dialog.module.css'

export interface ManageDialogProps {
  open: boolean
  onClose: () => void
  t: (key: string) => string
  settings: ConfigForm<unknown>
}

function now(): number {
  return Date.now()
}

export function ManageDialog({ open, onClose, t, settings }: ManageDialogProps) {
  const [payload, setPayload] = useState<QuickPhrasesPayload | null>(null)
  const [phrases, setPhrases] = useState<Phrase[]>([])
  const [ignored, setIgnored] = useState<string[]>([])
  const [hidden, setHidden] = useState<Set<string>>(new Set())
  const [draftText, setDraftText] = useState('')
  const [status, setStatus] = useState<'idle' | 'loading' | 'ready' | 'error'>('idle')
  const [saving, setSaving] = useState(false)
  const [failed, setFailed] = useState(false)
  const [refreshing, setRefreshing] = useState(false)
  const [refreshFailed, setRefreshFailed] = useState(false)
  const [pendingDelete, setPendingDelete] = useState<Phrase | null>(null)

  const subscribe = useMemo(() => settings.subscribe.bind(settings), [settings])
  const readSettings = useMemo(() => settings.getSnapshot.bind(settings), [settings])
  const setSetting = useMemo(() => settings.set.bind(settings), [settings])
  const settingsState = useSyncExternalStore(subscribe, readSettings)
  const values = (settingsState.value ?? {}) as {
    defaultAction?: unknown
    miningEnabled?: unknown
  }
  const defaultAction: PhraseAction =
    values.defaultAction === 'send' ? 'send' : DEFAULT_SETTINGS.defaultAction
  const miningEnabled = values.miningEnabled === false ? false : DEFAULT_SETTINGS.miningEnabled

  useEffect(() => {
    setPendingDelete(null)
    if (!open) return
    setFailed(false)
    setStatus('loading')
    void getConfig().then((result) => {
      if (!result.ok) {
        setStatus('error')
        return
      }
      setPayload(result.value)
      setPhrases(result.value.phrases)
      setIgnored(result.value.mining.ignored)
      setHidden(new Set())
      setStatus('ready')
    })
  }, [open])

  const candidates = useMemo<MineCandidate[]>(
    () => (payload?.candidates ?? []).filter((candidate) => !hidden.has(candidate.text)),
    [payload, hidden],
  )

  const addPhrase = (text: string): void => {
    const trimmed = text.trim()
    if (trimmed === '') return
    if (phrases.some((phrase) => phrase.text === trimmed)) {
      setDraftText('')
      return
    }
    const stamp = now()
    setPhrases((current) => [
      ...current,
      {
        // 稳定前缀 + 时间戳：host normalize 保留 id，保存后不再生成新 id。
        id: `p_${stamp.toString(36)}_${current.length}`,
        text: trimmed,
        order: current.length,
        createdAt: stamp,
        updatedAt: stamp,
      },
    ])
    setDraftText('')
  }

  const toggleSend = (id: string, next: boolean): void => {
    setPhrases((current) =>
      current.map((phrase) =>
        phrase.id === id
          ? { ...phrase, action: next ? 'send' : undefined, updatedAt: now() }
          : phrase,
      ),
    )
  }

  const cancelDelete = (): void => {
    setPendingDelete(null)
  }

  const confirmDelete = (): void => {
    if (pendingDelete === null) return
    setPhrases((current) => current.filter((phrase) => phrase.id !== pendingDelete.id))
    setPendingDelete(null)
  }

  const promote = (candidate: MineCandidate): void => {
    const trimmed = candidate.text.trim()
    if (trimmed === '') return
    if (!phrases.some((phrase) => phrase.text === trimmed)) {
      const stamp = now()
      setPhrases((current) => [
        ...current,
        {
          id: `p_${stamp.toString(36)}_${current.length}`,
          text: trimmed,
          order: current.length,
          createdAt: stamp,
          updatedAt: stamp,
        },
      ])
    }
    setHidden((current) => new Set(current).add(candidate.text))
  }

  const ignore = (candidate: MineCandidate): void => {
    setIgnored((current) =>
      current.includes(candidate.text) ? current : [...current, candidate.text],
    )
    setHidden((current) => new Set(current).add(candidate.text))
  }

  const refreshCandidates = (): void => {
    if (refreshing) return
    setRefreshing(true)
    setRefreshFailed(false)
    void mine().then((result) => {
      setRefreshing(false)
      if (!result.ok) {
        setRefreshFailed(true)
        return
      }
      setPayload((current) =>
        current === null ? current : { ...current, candidates: result.value.candidates },
      )
      setHidden(new Set())
    })
  }

  const save = (): void => {
    if (payload === null) return
    setSaving(true)
    setFailed(false)
    const mining: MiningData = { counts: payload.mining.counts, ignored }
    void putConfig({ phrases, mining }).then((result) => {
      setSaving(false)
      if (result.ok) {
        onClose()
      } else {
        setFailed(true)
      }
    })
  }

  return (
    <>
      <Modal
        open={open}
        onClose={saving ? () => undefined : onClose}
        title={t('dialog.title')}
        closeLabel={t('dialog.close')}
        className={styles.dialog}
        contentClassName={styles.content}
        footer={
          <>
            <Button variant="ghost" onClick={onClose} disabled={saving}>
              {t('dialog.cancel')}
            </Button>
            <Button
              variant="primary"
              onClick={save}
              disabled={saving || status !== 'ready'}
              data-quick-phrases-save=""
            >
              {saving ? t('dialog.saving') : t('dialog.save')}
            </Button>
          </>
        }
      >
        <div className={styles.sections} data-quick-phrases-manage-dialog="">
          <section className={styles.section}>
            <div className={styles.sectionHead}>
              <span className={styles.sectionTitle}>{t('dialog.defaultAction')}</span>
            </div>
            <SegmentedControl
              id="dsh-quick-phrases-default-action"
              value={defaultAction}
              options={[
                { value: 'insert', label: t('dialog.defaultAction.insert') },
                { value: 'send', label: t('dialog.defaultAction.send') },
              ]}
              label={t('dialog.defaultAction')}
              onChange={(next) => {
                void setSetting('defaultAction', next)
              }}
            />
          </section>

          <section className={styles.section}>
            <div className={styles.sectionHead}>
              <span className={styles.sectionTitle}>{t('dialog.mining')}</span>
              <Switch
                checked={miningEnabled}
                label={t('dialog.mining')}
                onChange={(next) => {
                  void setSetting('miningEnabled', next)
                }}
              />
            </div>
            <span className={styles.sectionHint}>{t('dialog.mining.hint')}</span>
          </section>

          <section className={styles.section}>
            <div className={styles.sectionHead}>
              <span className={styles.sectionTitle}>{t('dialog.mine.title')}</span>
              <Tag tone="neutral">{phrases.length}</Tag>
            </div>
            {status === 'loading' && <div className={styles.empty}>{t('panel.loading')}</div>}
            {status === 'error' && <div className={styles.failed}>{t('dialog.loadFailed')}</div>}
            {status === 'ready' && phrases.length === 0 && (
              <div className={styles.empty}>{t('dialog.mine.empty')}</div>
            )}
            {status === 'ready' && phrases.length > 0 && (
              <div className={styles.list}>
                {phrases.map((phrase) => (
                  <div className={styles.row} key={phrase.id} data-quick-phrases-phrase="">
                    <div className={styles.rowMain}>
                      <Tooltip label={phrase.text} onlyWhenClipped portal>
                        <span className={styles.rowText}>{phrase.text}</span>
                      </Tooltip>
                      {phrase.action === 'send' && (
                        <span className={styles.rowMeta}>{t('panel.badge.send')}</span>
                      )}
                    </div>
                    <div className={styles.rowActions}>
                      <Switch
                        checked={phrase.action === 'send'}
                        label={t('dialog.mine.send')}
                        onChange={(next) => toggleSend(phrase.id, next)}
                      />
                      <Tooltip label={t('dialog.mine.delete')} side="top" portal>
                        <Button
                          size="sm"
                          variant="ghost"
                          icon={<IconTrashOutlineRegular size={16} />}
                          aria-label={t('dialog.mine.delete')}
                          disabled={saving}
                          onClick={() => setPendingDelete(phrase)}
                        />
                      </Tooltip>
                    </div>
                  </div>
                ))}
              </div>
            )}
            <div className={styles.addRow}>
              <Input
                className={styles.addInput}
                value={draftText}
                placeholder={t('dialog.mine.placeholder')}
                aria-label={t('dialog.mine.placeholder')}
                onChange={(event) => setDraftText(event.currentTarget.value)}
                onKeyDown={(event) => {
                  if (event.key === 'Enter' && !event.nativeEvent.isComposing) {
                    event.preventDefault()
                    addPhrase(draftText)
                  }
                }}
              />
              <Button
                variant="ghost"
                icon={<IconPlusOutlineRegular size={16} />}
                onClick={() => addPhrase(draftText)}
                disabled={draftText.trim() === ''}
              >
                {t('dialog.mine.add')}
              </Button>
            </div>
          </section>

          <section className={styles.section}>
            <div className={styles.sectionHead}>
              <span className={styles.sectionTitle}>{t('dialog.mined.title')}</span>
              <Button
                size="sm"
                variant="ghost"
                disabled={refreshing || status !== 'ready'}
                onClick={refreshCandidates}
              >
                {refreshing ? t('dialog.mined.refreshing') : t('dialog.mined.refresh')}
              </Button>
              <Tag tone="neutral">{candidates.length}</Tag>
            </div>
            {status === 'ready' && candidates.length === 0 && (
              <div className={styles.empty}>{t('dialog.mined.empty')}</div>
            )}
            {status === 'ready' && candidates.length > 0 && (
              <div className={styles.list}>
                {candidates.map((candidate) => (
                  <div className={styles.row} key={candidate.text} data-quick-phrases-candidate="">
                    <div className={styles.rowMain}>
                      <Tooltip label={candidate.text} onlyWhenClipped portal>
                        <span className={styles.rowText}>{candidate.text}</span>
                      </Tooltip>
                      <span className={styles.rowMeta}>
                        {t('dialog.count').replace('{n}', String(candidate.count))}
                      </span>
                    </div>
                    <div className={styles.rowActions}>
                      <Button size="sm" variant="ghost" onClick={() => promote(candidate)}>
                        {t('dialog.mined.promote')}
                      </Button>
                      <Button size="sm" variant="ghost" onClick={() => ignore(candidate)}>
                        {t('dialog.mined.ignore')}
                      </Button>
                    </div>
                  </div>
                ))}
              </div>
            )}
            {refreshFailed && (
              <div className={styles.failed}>{t('dialog.mined.refreshFailed')}</div>
            )}
            {failed && <div className={styles.failed}>{t('dialog.saveFailed')}</div>}
          </section>
        </div>
      </Modal>

      <Modal
        open={open && pendingDelete !== null}
        onClose={cancelDelete}
        title={t('dialog.mine.deleteConfirm')}
        closeLabel={t('dialog.close')}
        tone="warning"
        footer={
          <>
            <Button
              variant="ghost"
              onClick={cancelDelete}
              data-modal-autofocus=""
              data-quick-phrases-delete-cancel=""
            >
              {t('dialog.cancel')}
            </Button>
            <Button
              variant="primary"
              className={styles.dangerButton}
              onClick={confirmDelete}
              data-quick-phrases-delete-confirm=""
            >
              {t('dialog.mine.delete')}
            </Button>
          </>
        }
      >
        {pendingDelete !== null && (
          <p className={styles.confirmText}>
            {t('dialog.mine.deleteHint').replace('{text}', () => pendingDelete.text)}
          </p>
        )}
      </Modal>
    </>
  )
}
