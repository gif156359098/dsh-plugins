import { useEffect, useRef, useState } from 'react'
import { serializePriceLines } from './card-model'
import { syncErrorKey, syncPricesApi, type SyncPriceResult } from './sync-api'
import cardStyles from './usage-card.module.css'
import dialogStyles from './sync-dialog.module.css'

export type SyncPriceDialogPhase = 'loading' | 'preview' | 'error'

export interface SyncPriceDialogProps {
  t: (key: string) => string
  /** 确认使用：把（可能已编辑的）价格表文本交给调用方（card-model.replacePrices）。 */
  onUse: (text: string) => void
  onClose: () => void
}

/** AI 同步价格表弹窗：挂载即检索 → 生成 → 预览（可编辑）→ 确认/重试。 */
export function SyncPriceDialog({ t, onUse, onClose }: SyncPriceDialogProps) {
  const [phase, setPhase] = useState<SyncPriceDialogPhase>('loading')
  const [result, setResult] = useState<SyncPriceResult | null>(null)
  const [text, setText] = useState('')
  const [error, setError] = useState<{ code: string; message: string } | null>(null)
  const [busy, setBusy] = useState(false)
  const ref = useRef<HTMLDivElement | null>(null)

  const generate = async (): Promise<void> => {
    setPhase('loading')
    setError(null)
    setBusy(true)
    const outcome = await syncPricesApi()
    setBusy(false)
    if (outcome.ok) {
      setResult(outcome.value)
      setText(serializePriceLines(outcome.value.prices))
      setPhase('preview')
    } else {
      setError(outcome.error)
      setPhase('error')
    }
  }

  // Mount = dialog opened (parent conditionally renders); kick off the first
  // generation once.
  useEffect(() => {
    void generate()
  }, [])

  useEffect(() => {
    ref.current?.focus()
    const onKey = (e: KeyboardEvent): void => {
      if (e.key === 'Escape') onClose()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [onClose])

  const interpolate = (key: string): string => t(key).replace('{message}', error?.message ?? '')

  const sourcesCount = result !== null ? result.sources.length : 0
  // 清单与跳过集合（旧版 host 不给这两个字段 → 空 → 整行不渲染）
  const requested = result?.requested ?? []
  const skipped = result?.skipped ?? []
  const covered = requested.length - skipped.length

  return (
    <div
      className={dialogStyles.dialogOverlay}
      role="presentation"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) onClose()
      }}
    >
      <div
        ref={ref}
        className={dialogStyles.dialog}
        role="dialog"
        aria-modal="true"
        aria-label={t('sync.dialogTitle')}
        tabIndex={-1}
      >
        <div className={dialogStyles.dialogTitle}>{t('sync.dialogTitle')}</div>
        {phase === 'loading' && (
          <div className={dialogStyles.dialogLoading}>{t('sync.loading')}</div>
        )}
        {phase === 'preview' && result !== null && (
          <>
            <textarea
              className={dialogStyles.dialogTextarea}
              value={text}
              onChange={(e) => setText(e.target.value)}
              spellCheck={false}
            />
            <div className={dialogStyles.dialogHint}>{t('sync.previewHint')}</div>
            <div className={dialogStyles.dialogHint}>{t('sync.genericPriceHint')}</div>
            {requested.length > 0 && (
              <div className={dialogStyles.dialogSkipped}>
                {skipped.length > 0
                  ? t('sync.covered')
                      .replace('{covered}', String(covered))
                      .replace('{total}', String(requested.length))
                      .replace('{models}', skipped.join(', '))
                  : t('sync.coveredAll').replace('{total}', String(requested.length))}
              </div>
            )}
            {result.syncFallback === true && (
              <div className={dialogStyles.dialogFallback}>{t('sync.fallbackHint')}</div>
            )}
            {sourcesCount > 0 && (
              <div className={dialogStyles.dialogSources}>
                <div>{t('sync.sources').replace('{count}', String(sourcesCount))}</div>
                <ul className={dialogStyles.dialogSourceList}>
                  {result.sources.map((s, i) => (
                    <li key={i} className={dialogStyles.dialogSourceItem}>
                      <a
                        className={dialogStyles.dialogSourceLink}
                        href={s.url}
                        target="_blank"
                        rel="noreferrer"
                      >
                        {s.title ?? s.url}
                      </a>
                    </li>
                  ))}
                </ul>
              </div>
            )}
            <div className={dialogStyles.dialogActions}>
              <button
                type="button"
                className={cardStyles.discard}
                disabled={busy}
                onClick={() => void generate()}
              >
                {t('sync.regenerate')}
              </button>
              <button type="button" className={cardStyles.discard} onClick={onClose}>
                {t('sync.cancel')}
              </button>
              <button
                type="button"
                className={cardStyles.save}
                onClick={() => {
                  onUse(text)
                  onClose()
                }}
              >
                {t('sync.use')}
              </button>
            </div>
          </>
        )}
        {phase === 'error' && error !== null && (
          <>
            <div className={dialogStyles.dialogError}>{interpolate(syncErrorKey(error.code))}</div>
            <div className={dialogStyles.dialogActions}>
              <button
                type="button"
                className={cardStyles.discard}
                disabled={busy}
                onClick={onClose}
              >
                {t('sync.cancel')}
              </button>
              <button
                type="button"
                className={cardStyles.save}
                disabled={busy}
                onClick={() => void generate()}
              >
                {t('sync.retry')}
              </button>
            </div>
          </>
        )}
      </div>
    </div>
  )
}
