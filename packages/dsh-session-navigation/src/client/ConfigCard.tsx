import { useEffect, useState, useSyncExternalStore } from 'react'
import type { ConfigForm } from '@deepseek-ai/dsh-client-ui-settings/client'
import type { Shortcuts } from '@deepseek-ai/dsh-client-shortcuts/client'
import { SettingsForm, Switch } from '@deepseek-ai/dsh-client-ui-primitives/client'
import { KeybindingField } from './KeybindingField.js'
import { TagManager } from './TagManager.js'
import type { NavigationStore } from './store.js'
import styles from './config.module.css'

export interface NavigationConfig {
  readonly autoClassify?: boolean
  readonly showTags?: boolean
  readonly showRowMenu?: boolean
}

export interface ConfigCardProps {
  readonly view?: 'summary' | 'page'
  readonly scope: ConfigForm<NavigationConfig>
  readonly store: NavigationStore
  readonly shortcuts?: Shortcuts
  readonly t: (key: string) => string
}

type Draft = {
  autoClassify: boolean
  showTags: boolean
  showRowMenu: boolean
}

function draftOf(value: NavigationConfig | undefined): Draft {
  return {
    autoClassify: value?.autoClassify !== false,
    showTags: value?.showTags !== false,
    showRowMenu: value?.showRowMenu !== false,
  }
}

export function ConfigCard({ view, scope, store, shortcuts, t }: ConfigCardProps) {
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
        { op: 'set', path: ['showRowMenu'], value: draft.showRowMenu },
      ])
      if (accepted) setDirty(false)
      else setFailed(true)
    } catch {
      setFailed(true)
    } finally {
      setSaving(false)
    }
  }

  const discard = (): void => {
    setDraft(draftOf(snap.value))
    setDirty(false)
    setFailed(false)
  }

  const disabled = !snap.writable || saving
  return (
    <SettingsForm
      labels={{
        unavailable: t('config.unavailable'),
        readOnly: t('config.readOnly'),
        saveFailed: t('config.saveFailed'),
        save: t('config.save'),
        saving: t('config.saving'),
      }}
      state={{
        available: snap.status === 'ready',
        writable: snap.writable,
        dirty: dirty && snap.writable,
        invalid: false,
        saving,
        failed,
      }}
      onSave={() => void save()}
      onDiscard={discard}
    >
      <div className={styles.form}>
        <div className={styles.field}>
          <span className={styles.label}>{t('config.autoClassify')}</span>
          <div className={styles.control}>
            <Switch
              checked={draft.autoClassify}
              label={t('config.autoClassify')}
              describedBy="dsn-auto-classify-hint"
              disabled={disabled}
              onChange={(checked) => set('autoClassify', checked)}
            />
          </div>
          <p className={styles.hint} id="dsn-auto-classify-hint">
            {t('config.autoClassifyHint')}
          </p>
        </div>
        <div className={styles.field}>
          <span className={styles.label}>{t('config.showTags')}</span>
          <div className={styles.control}>
            <Switch
              checked={draft.showTags}
              label={t('config.showTags')}
              describedBy="dsn-show-tags-hint"
              disabled={disabled}
              onChange={(checked) => set('showTags', checked)}
            />
          </div>
          <p className={styles.hint} id="dsn-show-tags-hint">
            {t('config.showTagsHint')}
          </p>
        </div>
        <div className={styles.field}>
          <span className={styles.label}>{t('config.showRowMenu')}</span>
          <div className={styles.control}>
            <Switch
              checked={draft.showRowMenu}
              label={t('config.showRowMenu')}
              describedBy="dsn-show-row-menu-hint"
              disabled={disabled}
              onChange={(checked) => set('showRowMenu', checked)}
            />
          </div>
          <p className={styles.hint} id="dsn-show-row-menu-hint">
            {t('config.showRowMenuHint')}
          </p>
        </div>
        {shortcuts !== undefined && <KeybindingField shortcuts={shortcuts} t={t} />}
        <TagManager store={store} t={t} />
      </div>
    </SettingsForm>
  )
}
