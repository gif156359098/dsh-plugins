import { useMemo, useSyncExternalStore } from 'react'
import type { SettingsScope } from '@deepseek-ai/dsh-client-ui-settings/client'
import { createCardModel, DELAY_MAX, DELAY_MIN, TRIGGER_MAX, TRIGGER_MIN } from './card-model.js'
import styles from './card.module.css'

export interface SettingsCardProps {
  /**
   * 页面索取的视图。`plugins.bundle.config` 只在 `page` 请求（表单本体）；
   * 保留该参数是为了对齐官方 `PluginConfigViewProps` 契约。
   */
  view?: 'summary' | 'page'
  /** 注入面：settingsScope.bind({ namespace: 'turn-fold' }) */
  scope: SettingsScope<unknown>
  /** 注入面：ctx.locale.bind(NS) 放宽为 (key: string) => string */
  t: (key: string) => string
}

/**
 * dsh-turn-fold 的配置表单（官方 PluginConfigForm 同构：只有保存才写入，
 * 离开页面即丢弃暂存编辑，没有折叠头 / 未保存徽标 / 放弃按钮）。
 */
export function SettingsCard({ view, scope, t }: SettingsCardProps) {
  const model = useMemo(
    () => createCardModel(scope as Parameters<typeof createCardModel>[0]),
    [scope],
  )
  const state = useSyncExternalStore(model.subscribe, model.getSnapshot)
  // 组合包配置只被索取 page 视图；summary 由页面自绘的标题承担
  if (view === 'summary') return null
  if (!state.ready) {
    return (
      <p className={styles.unavailable} role="status">
        {t('card.unavailable')}
      </p>
    )
  }
  const invalid = state.loadTriggerScreensInvalid || state.recycleDelaySecondsInvalid
  const saving = state.status === 'saving'
  return (
    <div className={styles.form}>
      {!state.writable && (
        <p className={styles.readOnly} role="status">
          {t('card.readOnly')}
        </p>
      )}
      <div className={styles.field}>
        <div className={styles.head}>
          <label className={styles.checkRow} htmlFor="dtf-enabled">
            <input
              id="dtf-enabled"
              type="checkbox"
              checked={state.enabled}
              disabled={!state.writable}
              onChange={(event) => model.setEnabled(event.target.checked)}
            />
            {t('card.enabled')}
          </label>
        </div>
        <p className={styles.hint}>{t('card.enabledHint')}</p>
      </div>
      <div className={styles.field}>
        <div className={styles.head}>
          <label className={styles.checkRow} htmlFor="dtf-auto-load">
            <input
              id="dtf-auto-load"
              type="checkbox"
              checked={state.autoLoadOlder}
              disabled={!state.writable}
              onChange={(event) => model.setAutoLoadOlder(event.target.checked)}
            />
            {t('card.autoLoadOlder')}
          </label>
        </div>
        <p className={styles.hint}>{t('card.autoLoadOlderHint')}</p>
      </div>
      <div className={styles.field}>
        <div className={styles.head}>
          <label className={styles.checkRow} htmlFor="dtf-anchor-guard">
            <input
              id="dtf-anchor-guard"
              type="checkbox"
              checked={state.anchorGuard}
              disabled={!state.writable}
              onChange={(event) => model.setAnchorGuard(event.target.checked)}
            />
            {t('card.anchorGuard')}
          </label>
        </div>
        <p className={styles.hint}>{t('card.anchorGuardHint')}</p>
      </div>
      <div className={styles.field}>
        <label className={styles.label} htmlFor="dtf-trigger">
          {t('card.loadTriggerScreens')}
        </label>
        <input
          id="dtf-trigger"
          className={state.loadTriggerScreensInvalid ? styles.inputInvalid : styles.input}
          type="number"
          min={TRIGGER_MIN}
          max={TRIGGER_MAX}
          value={state.loadTriggerScreensText}
          disabled={!state.writable || !state.autoLoadOlder}
          onChange={(event) => model.setLoadTriggerScreensText(event.target.value)}
        />
        <p className={styles.hint}>{t('card.loadTriggerScreensHint')}</p>
      </div>
      <div className={styles.field}>
        <div className={styles.head}>
          <label className={styles.checkRow} htmlFor="dtf-recycle">
            <input
              id="dtf-recycle"
              type="checkbox"
              checked={state.recycle}
              disabled={!state.writable}
              onChange={(event) => model.setRecycle(event.target.checked)}
            />
            {t('card.recycle')}
          </label>
        </div>
        <p className={styles.hint}>{t('card.recycleHint')}</p>
      </div>
      <div className={styles.field}>
        <label className={styles.label} htmlFor="dtf-delay">
          {t('card.recycleDelaySeconds')}
        </label>
        <input
          id="dtf-delay"
          className={state.recycleDelaySecondsInvalid ? styles.inputInvalid : styles.input}
          type="number"
          min={DELAY_MIN}
          max={DELAY_MAX}
          value={state.recycleDelaySecondsText}
          disabled={!state.writable || !state.recycle}
          onChange={(event) => model.setRecycleDelaySecondsText(event.target.value)}
        />
        <p className={styles.hint}>{t('card.recycleDelaySecondsHint')}</p>
      </div>
      <div className={styles.footer}>
        {invalid && (
          <p className={styles.invalid} role="status">
            {t('card.invalid')}
          </p>
        )}
        {state.status === 'error' && (
          <p className={styles.failed} role="status">
            {t('card.saveFailed')}
          </p>
        )}
        <button
          type="button"
          className={styles.save}
          disabled={!state.dirty || invalid || saving || !state.writable}
          onClick={() => void model.save()}
        >
          {saving ? t('card.saving') : t('card.save')}
        </button>
      </div>
    </div>
  )
}
