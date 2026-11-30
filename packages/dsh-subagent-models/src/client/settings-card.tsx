/**
 * 插件设置表单（侧栏「插件」页 · `plugins.bundle.config`）。
 *
 * 形态照官方 PluginConfigForm：无卡片外壳、字段间 0.5px 分隔、footer 只有「保存」，
 * 没有「未保存」徽标与「放弃修改」按钮（官方契约：离开页面即丢弃暂存）。
 * 字段控件官方只提供文本/数字/密钥三种，枚举与布尔需自绘字段行，但外壳口径不变。
 */
import { useMemo, useSyncExternalStore } from 'react'
import type { ConfigForm } from '@deepseek-ai/dsh-client-ui-settings/client'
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
  if (!state.ready) {
    return (
      <p className={styles.unavailable} role="status">
        {t('card.unavailable')}
      </p>
    )
  }
  const disabled = !state.writable || state.status === 'saving'
  return (
    <div className={styles.form}>
      {!state.writable && (
        <p className={styles.readOnly} role="status">
          {t('card.readOnly')}
        </p>
      )}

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
        <label className={styles.checkRow}>
          <input
            type="checkbox"
            checked={state.autoSyncGlobal}
            disabled={disabled}
            onChange={(e) => model.setAutoSyncGlobal(e.target.checked)}
          />
          <span className={styles.radioText}>
            <span>{t('card.autoSync.label')}</span>
            <span className={styles.hint}>{t('card.autoSync.hint')}</span>
          </span>
        </label>
      </div>

      <div className={styles.field}>
        <label className={styles.checkRow}>
          <input
            type="checkbox"
            checked={state.autoAlignOnLoad}
            disabled={disabled}
            onChange={(e) => model.setAutoAlignOnLoad(e.target.checked)}
          />
          <span className={styles.radioText}>
            <span>{t('card.autoAlign.label')}</span>
            <span className={styles.hint}>{t('card.autoAlign.hint')}</span>
          </span>
        </label>
      </div>

      <div className={styles.footer}>
        {state.status === 'error' && (
          <p className={styles.failed} role="status">
            {t('card.saveFailed')}
          </p>
        )}
        <button
          type="button"
          className={styles.save}
          disabled={!state.dirty || disabled}
          onClick={() => void model.save()}
        >
          {state.status === 'saving' ? t('card.saving') : t('card.save')}
        </button>
      </div>
    </div>
  )
}
