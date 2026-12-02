import { useEffect, useState, useSyncExternalStore } from 'react'
import type { ConfigForm } from '@deepseek-ai/dsh-client-ui-settings/client'
import { TagManager } from './TagManager.js'
import type { NavigationStore } from './store.js'
import styles from './config.module.css'

export interface NavigationConfig {
  readonly autoClassify?: boolean
  readonly showTags?: boolean
}

export interface ConfigCardProps {
  readonly view?: 'summary' | 'page'
  readonly scope: ConfigForm<NavigationConfig>
  readonly store: NavigationStore
  readonly t: (key: string) => string
}

type Draft = {
  autoClassify: boolean
  showTags: boolean
}

function draftOf(value: NavigationConfig | undefined): Draft {
  return {
    autoClassify: value?.autoClassify !== false,
    showTags: value?.showTags !== false,
  }
}

export function ConfigCard({ view, scope, store, t }: ConfigCardProps) {
  const snap = useSyncExternalStore(
    (listener) => scope.subscribe(listener),
    () => scope.getSnapshot(),
  )
  const [draft, setDraft] = useState<Draft>(() => draftOf(snap.value))
  const [dirty, setDirty] = useState(false)
  const [saving, setSaving] = useState(false)
  const [failed, setFailed] = useState(false)

  useEffect(() => {
    if (dirty) return
    setDraft(draftOf(snap.value))
  }, [snap.value, dirty])

  if (view === 'summary') return null
  if (snap.status !== 'ready') {
    return (
      <p className={styles.unavailable} role="status">
        {t('config.unavailable')}
      </p>
    )
  }

  const set = (field: keyof Draft, checked: boolean): void => {
    setDraft((current) => ({ ...current, [field]: checked }))
    setDirty(true)
    setFailed(false)
  }

  const save = async (): Promise<void> => {
    setSaving(true)
    setFailed(false)
    try {
      const accepted = await scope.mutate([
        { op: 'set', path: ['autoClassify'], value: draft.autoClassify },
        { op: 'set', path: ['showTags'], value: draft.showTags },
      ])
      if (accepted) setDirty(false)
      else setFailed(true)
    } catch {
      setFailed(true)
    } finally {
      setSaving(false)
    }
  }

  return (
    <div className={styles.form}>
      {!snap.writable && (
        <p className={styles.readOnly} role="status">
          {t('config.readOnly')}
        </p>
      )}
      <div className={styles.field}>
        <label className={styles.checkRow} htmlFor="dsn-auto-classify">
          <input
            id="dsn-auto-classify"
            type="checkbox"
            checked={draft.autoClassify}
            disabled={!snap.writable || saving}
            onChange={(event) => set('autoClassify', event.target.checked)}
          />
          <span>
            <span className={styles.label}>{t('config.autoClassify')}</span>
            <span className={styles.hint}>{t('config.autoClassifyHint')}</span>
          </span>
        </label>
      </div>
      <div className={styles.field}>
        <label className={styles.checkRow} htmlFor="dsn-show-tags">
          <input
            id="dsn-show-tags"
            type="checkbox"
            checked={draft.showTags}
            disabled={!snap.writable || saving}
            onChange={(event) => set('showTags', event.target.checked)}
          />
          <span>
            <span className={styles.label}>{t('config.showTags')}</span>
            <span className={styles.hint}>{t('config.showTagsHint')}</span>
          </span>
        </label>
      </div>
      <TagManager store={store} t={t} />
      <div className={styles.footer}>
        {failed && (
          <p className={styles.failed} role="status">
            {t('config.saveFailed')}
          </p>
        )}
        <button
          type="button"
          className={styles.save}
          disabled={!dirty || !snap.writable || saving}
          onClick={() => void save()}
        >
          {saving ? t('config.saving') : t('config.save')}
        </button>
      </div>
    </div>
  )
}
