/**
 * 插件设置表单（侧栏「插件」页 · `plugins.bundle.config`）。
 *
 * 形态照官方 PluginConfigForm：无卡片外壳、字段间 0.5px 分隔、footer 只有「保存」，
 * 没有「未保存」徽标与「放弃修改」按钮（官方契约：离开页面即丢弃暂存）。
 * 字段控件官方只提供文本/数字/密钥三种，枚举与布尔需自绘字段行，但外壳口径不变。
 */
import { useCallback, useEffect, useMemo, useState, useSyncExternalStore } from 'react'
import type { ConfigForm } from '@deepseek-ai/dsh-client-ui-settings/client'
import { getDiag, syncNow } from './config-api.js'
import { createSettingsModel, type SettingsScopeLike } from './settings-model.js'
import { notifySynced } from './sync-bus.js'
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
  // 官方「子代理模型选择」条目的启用状态：未启用时整个插件没有可同步的对象，
  // 这里是用户唯一能自己发现并开启的地方（命令弹层也有，但设置页更符合心智）。
  const [enabled, setEnabled] = useState<boolean | undefined>(undefined)
  const [enabling, setEnabling] = useState(false)
  const [enableError, setEnableError] = useState<string | undefined>(undefined)

  const readEnabled = useCallback(() => {
    void getDiag().then((result) => {
      if (result.ok) setEnabled(result.value.globalEnabled)
    })
  }, [])
  useEffect(readEnabled, [readEnabled])

  const enableAndSync = useCallback(() => {
    setEnabling(true)
    setEnableError(undefined)
    void syncNow(undefined, 'global')
      .then((result) => {
        if (!result.ok) {
          setEnableError(result.error.message)
          return
        }
        setEnabled(true)
        notifySynced()
      })
      .finally(() => setEnabling(false))
  }, [])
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
        <span className={styles.label}>{t('card.selection.label')}</span>
        {enabled === false ? (
          <div className={styles.enableRow}>
            <span className={styles.hint}>{t('card.selection.off')}</span>
            <button
              type="button"
              className={styles.enable}
              disabled={enabling}
              onClick={enableAndSync}
            >
              {enabling ? t('card.selection.enabling') : t('card.selection.enable')}
            </button>
          </div>
        ) : (
          <span className={styles.hint}>
            {enabled === true ? t('card.selection.on') : t('card.selection.unknown')}
          </span>
        )}
        {enableError !== undefined && (
          <p className={styles.failed} role="status">
            {enableError}
          </p>
        )}
      </div>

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
