import { useEffect, useRef, useState } from 'react'
import { Button, Modal } from '@deepseek-ai/dsh-client-ui-primitives/client'
import styles from './card.module.css'
import dialogStyles from './dialog.module.css'
import { generatePhrasesApi, type GenerateLocale, type GenerateResult } from './generate-api.js'

export type DialogPhase = 'loading' | 'preview' | 'error'

export interface GenerateDialogProps {
  locale: GenerateLocale
  t: (key: string) => string
  /** 当前 textarea 已有自定义提示语条数（>0 时显示替换提示）。 */
  existingCount: number
  onUse: (phrases: string[]) => void
  onClose: () => void
}

const COUNT = 12

/** 错误码 → locale key（未知码回退 bad-request 文案键）。 */
function errorKey(code: string): string {
  const known = [
    'transport',
    'web-unavailable',
    'search-failed',
    'deep-search-available',
    'agent-failed',
    'llm-unavailable',
    'generation-failed',
    'parse-failed',
    'bad-request',
    'internal',
  ]
  return known.includes(code) ? 'dialog.error.' + code : 'dialog.error.bad-request'
}

export function GenerateDialog({ locale, t, existingCount, onUse, onClose }: GenerateDialogProps) {
  const [phase, setPhase] = useState<DialogPhase>('loading')
  const [result, setResult] = useState<GenerateResult | null>(null)
  const [error, setError] = useState<{ code: string; message: string } | null>(null)
  const [busy, setBusy] = useState(false)
  const [deep, setDeep] = useState(false)
  const ref = useRef<HTMLDivElement | null>(null)
  const returnFocus = useRef<HTMLElement | null>(null)

  // 官方 Modal 没有焦点管理：打开聚焦初始控件、Tab 留在对话框内、关闭还原焦点。
  useEffect(() => {
    returnFocus.current =
      document.activeElement instanceof HTMLElement ? document.activeElement : null
    const root = ref.current?.closest('[role="dialog"]') as HTMLElement | null
    if (root === null) return
    const initial = root.querySelector<HTMLElement>('[data-modal-autofocus]')
    if (initial !== null) initial.focus()
    else ref.current?.focus()
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== 'Tab') return
      const focusables = Array.from(
        root.querySelectorAll<HTMLElement>(
          'button:not([disabled]), input:not([disabled]), [tabindex]:not([tabindex="-1"])',
        ),
      ).filter((el) => el.offsetParent !== null)
      if (focusables.length === 0) return
      const first = focusables[0]!
      const last = focusables[focusables.length - 1]!
      if (event.shiftKey && document.activeElement === first) {
        event.preventDefault()
        last.focus()
      } else if (!event.shiftKey && document.activeElement === last) {
        event.preventDefault()
        first.focus()
      }
    }
    root.addEventListener('keydown', onKeyDown)
    return () => {
      root.removeEventListener('keydown', onKeyDown)
      returnFocus.current?.focus()
    }
  }, [])

  const generate = async (mode?: 'deep'): Promise<void> => {
    setDeep(mode === 'deep')
    setPhase('loading')
    setError(null)
    setBusy(true)
    const outcome = await generatePhrasesApi({ locale, count: COUNT, mode })
    setBusy(false)
    if (outcome.ok) {
      setResult(outcome.value)
      setPhase('preview')
    } else {
      setError(outcome.error)
      setPhase('error')
    }
  }

  // Mount = dialog opened (parent conditionally renders); kick off the first
  // generation once. `generate` is stable across renders of this instance.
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

  const replaceHint =
    existingCount > 0 ? t('dialog.replaceHint').replace('{count}', String(existingCount)) : null
  const errorText = error !== null ? interpolate(errorKey(error.code)) : null

  return (
    <Modal
      open
      onClose={onClose}
      title={t('dialog.title')}
      closeLabel={t('dialog.close')}
      className={dialogStyles.dialog}
      contentClassName={dialogStyles.dialogContent}
      footer={
        phase === 'preview' && result !== null ? (
          <>
            <button
              type="button"
              className={styles.discard + ' dts-dialogRegenerate'}
              disabled={busy}
              onClick={() => void generate()}
            >
              {t('dialog.regenerate')}
            </button>
            <button
              type="button"
              className={styles.discard + ' dts-dialogCancel'}
              onClick={onClose}
            >
              {t('dialog.cancel')}
            </button>
            <button
              type="button"
              className={styles.save + ' dts-dialogUse'}
              onClick={() => {
                onUse(result.phrases)
                onClose()
              }}
            >
              {t('dialog.use')}
            </button>
          </>
        ) : phase === 'error' && error !== null ? (
          <>
            {error.code === 'deep-search-available' && (
              <Button
                size="sm"
                variant="outline"
                data-dts-deep-search
                disabled={busy}
                onClick={() => void generate('deep')}
              >
                {t('dialog.deepSearch')}
              </Button>
            )}
            <button
              type="button"
              className={styles.discard + ' dts-dialogCancel'}
              disabled={busy}
              onClick={onClose}
            >
              {t('dialog.cancel')}
            </button>
            <button
              type="button"
              className={styles.save + ' dts-dialogRetry'}
              disabled={busy}
              onClick={() => void generate()}
            >
              {t('dialog.retry')}
            </button>
          </>
        ) : undefined
      }
    >
      <div ref={ref} tabIndex={-1} data-dts-generate-dialog="">
        {phase === 'loading' && (
          <div role="status" className={dialogStyles.dialogLoading}>
            {t(deep ? 'dialog.deepLoading' : 'dialog.loading')}
          </div>
        )}
        {phase === 'preview' && result !== null && (
          <>
            {replaceHint !== null && <div className={dialogStyles.dialogHint}>{replaceHint}</div>}
            <ol className={dialogStyles.dialogList}>
              {result.phrases.map((phrase, i) => (
                <li key={`${phrase}-${i}`} className={dialogStyles.dialogItem}>
                  {phrase}
                </li>
              ))}
            </ol>
            <div className={dialogStyles.dialogSources}>
              {result.sources.length > 0 ? (
                <details>
                  <summary>
                    {t('dialog.sources').replace('{count}', String(result.sources.length))}
                  </summary>
                  <ul>
                    {result.sources.map(({ url, title }) => (
                      <li key={url}>
                        <a href={url} target="_blank" rel="noopener noreferrer">
                          {title || url}
                        </a>
                      </li>
                    ))}
                  </ul>
                </details>
              ) : (
                t('dialog.unsourced')
              )}
            </div>
          </>
        )}
        {phase === 'error' && error !== null && (
          <div role="status" className={dialogStyles.dialogError}>
            {errorText}
          </div>
        )}
      </div>
    </Modal>
  )
}
