import { useEffect, useState } from 'react'
import { Button } from '@deepseek-ai/dsh-client-ui-primitives'
import {
  applySession,
  describeSession,
  type AllowedModelRoute,
  type SessionDescribe,
} from './config-api.js'
import styles from './view.module.css'

export interface SubagentModelsViewProps {
  sessionId: string
  t: (key: string) => string
}

function routeKey(r: AllowedModelRoute): string {
  return r.provider + '/' + r.model
}

function equalRoutes(a: AllowedModelRoute[], b: AllowedModelRoute[]): boolean {
  if (a.length !== b.length) return false
  for (let i = 0; i < a.length; i++) {
    if (a[i].provider !== b[i].provider || a[i].model !== b[i].model) return false
  }
  return true
}

export function SubagentModelsView({ sessionId, t }: SubagentModelsViewProps) {
  const [data, setData] = useState<SessionDescribe | null>(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [applying, setApplying] = useState(false)
  const [status, setStatus] = useState<string | null>(null)
  const [statusOk, setStatusOk] = useState(true)

  const load = async () => {
    setLoading(true)
    setError(null)
    const r = await describeSession(sessionId)
    if (r.ok) setData(r.value)
    else setError(r.error.message)
    setLoading(false)
  }

  useEffect(() => {
    void load()
  }, [sessionId])

  const currentList = data?.current ?? []
  const globalList = data?.global.allowedModels ?? []
  const same = data ? equalRoutes(currentList, globalList) : false
  const canSync = !!data && data.global.enabled && data.current !== null && !same && !applying

  async function onSync() {
    setApplying(true)
    setStatus(null)
    const r = await applySession(sessionId)
    setApplying(false)
    if (r.ok) {
      const updated = r.value.status === 'updated'
      setStatusOk(r.value.status !== 'failed')
      setStatus(t(updated ? 'state.updated' : 'state.skipped'))
      await load()
    } else {
      setStatusOk(false)
      setStatus(t('state.failed'))
    }
  }

  return (
    <div className={styles.view}>
      <div className={styles.title}>{t('section.title')}</div>
      {loading && <p className={styles.empty}>{t('loading')}</p>}
      {error && <p className={styles.statusError}>{error}</p>}
      {data && !loading && (
        <>
          <section className={styles.section}>
            <div className={styles.sectionHead}>
              <span className={styles.sectionLabel}>{t('section.current')}</span>
              <span className={same ? styles.badgeSame : styles.badgeDiff}>
                {same ? t('badge.same') : t('badge.diff')}
              </span>
            </div>
            {currentList.length === 0 ? (
              <p className={styles.empty}>{t('section.empty')}</p>
            ) : (
              <div className={styles.list}>
                {currentList.map((r) => (
                  <span key={routeKey(r)} className={styles.route}>
                    {routeKey(r)}
                  </span>
                ))}
              </div>
            )}
          </section>
          <section className={styles.section}>
            <div className={styles.sectionHead}>
              <span className={styles.sectionLabel}>{t('section.global')}</span>
            </div>
            <div className={styles.list}>
              {globalList.map((r) => (
                <span key={routeKey(r)} className={styles.route}>
                  {routeKey(r)}
                </span>
              ))}
            </div>
          </section>
          <div className={styles.footer}>
            <Button variant="primary" size="md" disabled={!canSync} onClick={() => void onSync()}>
              {applying ? t('action.syncing') : t('action.sync')}
            </Button>
            <Button variant="ghost" size="md" disabled={applying} onClick={() => void load()}>
              {t('action.refresh')}
            </Button>
            {status && (
              <span className={statusOk ? styles.status : styles.statusError}>{status}</span>
            )}
            {!data.global.enabled && <span className={styles.status}>{t('state.disabled')}</span>}
          </div>
        </>
      )}
    </div>
  )
}
