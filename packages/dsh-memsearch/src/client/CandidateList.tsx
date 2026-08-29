import type { MemsearchApi } from './api.js'
import type { Candidate } from './types.js'
import styles from './candidate-list.module.css'

export interface CandidateListProps {
  api: MemsearchApi
  sessionId: string
  candidates: Candidate[]
  busy: string | null
  onBusy: (name: string | null) => void
  onToast: (kind: 'ok' | 'err', text: string) => void
  onDismiss: (name: string) => void
  onInstalled: () => void
  t: (key: string, params?: Record<string, string>) => string
  /** 禁用 Review/Install（设置页 root 作用域无 sessionId，无法排队到 live agent）；Dismiss 不受影响 */
  actionsDisabled?: boolean
}

/** 技能候选列表：Review（排队评审）/ Install（后台安装）/ Dismiss（本地忽略）。 */
export function CandidateList({
  api,
  sessionId,
  candidates,
  busy,
  onBusy,
  onToast,
  onDismiss,
  onInstalled,
  t,
  actionsDisabled = false,
}: CandidateListProps) {
  const act = (candidate: Candidate, action: 'review' | 'install'): void => {
    onBusy(candidate.name)
    const call: Promise<{ ok: boolean; target?: string; error?: string }> =
      action === 'review'
        ? api.review(sessionId, candidate.name)
        : api.install(sessionId, candidate.name)
    call
      .then((r) => {
        if (!r.ok) throw new Error(r.error || 'request failed')
        if (action === 'review') {
          onToast('ok', t('candidates.reviewQueued'))
        } else {
          onToast(
            'ok',
            t('candidates.installing', { name: candidate.name, target: r.target ?? '' }),
          )
          onInstalled()
        }
      })
      .catch((err: Error) => {
        onToast('err', t('candidates.error', { message: String(err.message || err) }))
      })
      .finally(() => onBusy(null))
  }

  if (candidates.length === 0) {
    return <p className={styles.empty}>{t('candidates.empty')}</p>
  }

  return (
    <div className={styles.list}>
      {candidates.map((candidate) => (
        <div className={styles.item} key={candidate.name}>
          <div className={styles.main}>
            <div className={styles.nameRow}>
              {candidate.name}
              <span className={styles.tag}>{candidate.status}</span>
            </div>
            {candidate.description && <div className={styles.desc}>{candidate.description}</div>}
            <div className={styles.meta}>
              {candidate.sources.length > 0 && (
                <>
                  {t('candidates.from')}{' '}
                  {candidate.sources.slice(0, 3).map((s) => (
                    <code key={s}>{s}</code>
                  ))}
                  {candidate.sources.length > 3 && <span> +{candidate.sources.length - 3}</span>}
                </>
              )}
              {' · '}
              {t('candidates.occurrences', { count: String(candidate.occurrences) })}
              {candidate.installedPaths.length > 0 && (
                <> · {t('candidates.installedTo', { path: candidate.installedPaths[0] })}</>
              )}
            </div>
            {candidate.reason && <div className={styles.meta}>{candidate.reason}</div>}
          </div>
          <div className={styles.actions}>
            {candidate.status === 'candidate' && (
              <>
                <button
                  type="button"
                  className={styles.primary}
                  disabled={busy === candidate.name || actionsDisabled}
                  onClick={() => act(candidate, 'review')}
                >
                  {busy === candidate.name ? t('candidates.pending') : t('candidates.review')}
                </button>
                <button
                  type="button"
                  className={styles.secondary}
                  disabled={busy === candidate.name || actionsDisabled}
                  onClick={() => act(candidate, 'install')}
                >
                  {busy === candidate.name ? t('candidates.pending') : t('candidates.install')}
                </button>
                {actionsDisabled && (
                  <span className={styles.hint}>{t('candidates.sessionHint')}</span>
                )}
              </>
            )}
            <button
              type="button"
              className={styles.ghost}
              onClick={() => onDismiss(candidate.name)}
            >
              {t('candidates.dismiss')}
            </button>
          </div>
        </div>
      ))}
    </div>
  )
}
