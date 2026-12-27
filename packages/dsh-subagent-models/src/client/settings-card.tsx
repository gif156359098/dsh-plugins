/**
 * 插件设置表单（侧栏「插件」页 · `plugins.bundle.config`）。
 *
 * 外壳与页脚直接使用官方 SettingsForm；字段行几何照官方 fields（13px/500 标签、
 * 12px/1.5 提示、字段间 0.5px 发丝线）。官方控件没有单选/多行形态，这两类保留
 * 自绘字段，但布尔一律使用官方 Switch。
 */
import { useMemo, useSyncExternalStore } from 'react'
import type { ConfigForm } from '@deepseek-ai/dsh-client-ui-settings/client'
import { SettingsForm, Switch } from '@deepseek-ai/dsh-client-ui-primitives/client'
import { createSettingsModel, type SettingsScopeLike } from './settings-model.js'
import styles from './settings-card.module.css'

export interface SettingsCardProps {
  /** 页面索取的视图；组合包配置只会以 page 视图索取。 */
  view?: 'summary' | 'page'
  /** 注入自 slot 注册：ctx.configForms.get('dsh-subagent-models')。 */
  scope: ConfigForm<unknown>
  /** 注入自 slot 注册：ctx.locale.bind(NS)。 */
  t: (key: string) => string
}

export function SettingsCard({ view, scope, t }: SettingsCardProps) {
  const model = useMemo(() => createSettingsModel(scope as unknown as SettingsScopeLike), [scope])
  const state = useSyncExternalStore(model.subscribe, model.getSnapshot)
  if (view === 'summary') return null
  const saving = state.status === 'saving'
  const disabled = !state.writable || saving
  return (
    <SettingsForm
      labels={{
        unavailable: t('card.unavailable'),
        readOnly: t('card.readOnly'),
        saveFailed: t('card.saveFailed'),
        save: t('card.save'),
        saving: t('card.saving'),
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
          <span className={styles.label}>{t('card.mode.label')}</span>
          <div className={styles.radios} role="radiogroup" aria-label={t('card.mode.label')}>
            <label className={styles.checkRow}>
              <input
                type="radio"
                name="dsm-global-sync-mode"
                checked={state.mode === 'add'}
                disabled={disabled}
                onChange={() => model.setMode('add')}
              />
              <span className={styles.radioText}>
                <span>{t('card.mode.add')}</span>
                <span className={styles.hint}>{t('card.mode.addHint')}</span>
              </span>
            </label>
            <label className={styles.checkRow}>
              <input
                type="radio"
                name="dsm-global-sync-mode"
                checked={state.mode === 'full'}
                disabled={disabled}
                onChange={() => model.setMode('full')}
              />
              <span className={styles.radioText}>
                <span>{t('card.mode.full')}</span>
                <span className={styles.hint}>{t('card.mode.fullHint')}</span>
              </span>
            </label>
          </div>
        </div>

        <div className={styles.field}>
          <span className={styles.label}>{t('card.autoSync.label')}</span>
          <div className={styles.control}>
            <Switch
              checked={state.autoSyncGlobal}
              label={t('card.autoSync.label')}
              disabled={disabled}
              onChange={model.setAutoSyncGlobal}
            />
          </div>
          <p className={styles.hint}>{t('card.autoSync.hint')}</p>
        </div>

        <div className={styles.field}>
          <span className={styles.label}>{t('card.autoAlign.label')}</span>
          <div className={styles.control}>
            <Switch
              checked={state.autoAlignOnLoad}
              label={t('card.autoAlign.label')}
              disabled={disabled}
              onChange={model.setAutoAlignOnLoad}
            />
          </div>
          <p className={styles.hint}>{t('card.autoAlign.hint')}</p>
        </div>
      </div>
    </SettingsForm>
  )
}
