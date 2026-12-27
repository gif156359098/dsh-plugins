import { useMemo, useSyncExternalStore } from 'react'
import type { ConfigForm } from '@deepseek-ai/dsh-client-ui-settings/client'
import type { Shortcuts } from '@deepseek-ai/dsh-client-shortcuts/client'
import { SettingsForm, Switch } from '@deepseek-ai/dsh-client-ui-primitives/client'
import { createConfigModel, type NavigationConfig } from './config-model.js'
import { KeybindingField } from './KeybindingField.js'
import { TagManager } from './TagManager.js'
import type { NavigationStore } from './store.js'
import styles from './config.module.css'

export type { NavigationConfig } from './config-model.js'

export interface ConfigCardProps {
  readonly view?: 'summary' | 'page'
  readonly scope: ConfigForm<NavigationConfig>
  readonly store: NavigationStore
  readonly shortcuts?: Shortcuts
  readonly t: (key: string) => string
}

/**
 * 插件配置页。三个开关走官方 SettingsForm 的暂存语义：只有点保存才写入，
 * 且只提交真正发生变化的字段。快捷键与标签各有自己的持久化入口，不属于
 * 这份配置命名空间，故放在表单下方独立的「立即生效」分区，不混进保存按钮。
 */
export function ConfigCard({ view, scope, store, shortcuts, t }: ConfigCardProps) {
  const model = useMemo(() => createConfigModel(scope), [scope])
  const state = useSyncExternalStore(model.subscribe, model.getSnapshot)
  if (view === 'summary') return null

  const saving = state.status === 'saving'
  const disabled = !state.writable || saving

  return (
    <>
      <SettingsForm
        labels={{
          unavailable: t('config.unavailable'),
          readOnly: t('config.readOnly'),
          saveFailed: t('config.saveFailed'),
          save: t('config.save'),
          saving: t('config.saving'),
        }}
        state={{
          available: state.ready,
          writable: state.writable,
          dirty: state.dirty && state.writable,
          invalid: false,
          saving,
          failed: state.status === 'error',
        }}
        onSave={() => void model.save()}
        onDiscard={model.discard}
      >
        <div className={styles.form}>
          <div className={styles.field}>
            <span className={styles.label}>{t('config.autoClassify')}</span>
            <div className={styles.control}>
              <Switch
                checked={state.values.autoClassify}
                label={t('config.autoClassify')}
                describedBy="dsn-auto-classify-hint"
                disabled={disabled}
                onChange={(checked) => model.set('autoClassify', checked)}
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
                checked={state.values.showTags}
                label={t('config.showTags')}
                describedBy="dsn-show-tags-hint"
                disabled={disabled}
                onChange={(checked) => model.set('showTags', checked)}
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
                checked={state.values.showRowMenu}
                label={t('config.showRowMenu')}
                describedBy="dsn-show-row-menu-hint"
                disabled={disabled}
                onChange={(checked) => model.set('showRowMenu', checked)}
              />
            </div>
            <p className={styles.hint} id="dsn-show-row-menu-hint">
              {t('config.showRowMenuHint')}
            </p>
          </div>
        </div>
      </SettingsForm>
      <section className={styles.immediate} aria-labelledby="dsn-immediate-title">
        <div className={styles.immediateHead}>
          <h3 className={styles.immediateTitle} id="dsn-immediate-title">
            {t('config.immediateTitle')}
          </h3>
          <p className={styles.hint}>{t('config.immediateHint')}</p>
        </div>
        {shortcuts !== undefined && <KeybindingField shortcuts={shortcuts} t={t} />}
        <TagManager store={store} t={t} />
      </section>
    </>
  )
}
