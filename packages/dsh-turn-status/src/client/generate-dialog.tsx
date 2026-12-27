import { useEffect, useState } from 'react'
import { Button, Modal } from '@deepseek-ai/dsh-client-ui-primitives/client'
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
            <Button
              variant="ghost"
              size="sm"
              className="dts-dialogRegenerate"
              disabled={busy}
              onClick={() => void generate()}
            >
              {t('dialog.regenerate')}
            </Button>
            <Button variant="ghost" size="sm" className="dts-dialogCancel" onClick={onClose}>
              {t('dialog.cancel')}
            </Button>
            <Button
              variant="primary"
              size="sm"
              className="dts-dialogUse"
              onClick={() => {
                onUse(result.phrases)
                onClose()
              }}
            >
              {t('dialog.use')}
            </Button>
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
            <Button
              variant="ghost"
              size="sm"
              className="dts-dialogCancel"
              disabled={busy}
              onClick={onClose}
            >
              {t('dialog.cancel')}
            </Button>
            <Button
              variant="primary"
              size="sm"
              className="dts-dialogRetry"
              disabled={busy}
              onClick={() => void generate()}
            >
              {t('dialog.retry')}
            </Button>
          </>
        ) : undefined
      }
    >
      <div data-dts-generate-dialog="">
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
