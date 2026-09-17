/**
 * 输入历史配置表单。
 *
 * 0.1.6-alpha.2 契约：插件自带的配置注册进侧栏「插件」页的 `plugins.bundle.config`，
 * 显示在组合包页面的描述与行之间；页面负责标题、图标与面包屑，这里只提供表单本体与
 * 保存控件（官方 PluginConfigForm 同构：只读提示 + 字段 + footer 的失败提示与保存）。
 * 官方表单没有「放弃修改」控件 —— 离开页面即丢弃全部暂存编辑，故模型随本组件生灭。
 */
import { useMemo, useSyncExternalStore } from 'react'
import type { SettingsScope } from '@deepseek-ai/dsh-client-ui-settings/client'
import { createSettingsModel, type SettingsModelSnapshot } from './settings-model.js'
import styles from './settings-card.module.css'

export interface SettingsCardProps {
  /**
   * 页面索取的视图。`plugins.bundle.config` 只在 `page` 请求（表单本体）；
   * 保留该参数是为了对齐官方 `PluginConfigViewProps` 契约。
   */
  view?: 'summary' | 'page'
  /** Injected by the slot registration: settingsScope.bind({ namespace: 'input-history' }) */
  scope: SettingsScope<unknown>
  /** Injected by the slot registration: ctx.locale.bind(NS) widened to (key: string) => string */
  t: (key: string) => string
}

export function SettingsCard({ view, scope, t }: SettingsCardProps) {
  const model = useMemo(() => createSettingsModel(scope), [scope])
  const state = useSyncExternalStore<SettingsModelSnapshot>(model.subscribe, model.getSnapshot)
  // 组合包配置只被索取 page 视图；summary 由页面自绘的标题承担，这里保持无输出
  if (view === 'summary') return null
  // 命名空间未就绪（host 未加载/未启用）：官方以 unavailable 文案占位
  if (!state.ready) {
    return (
      <p className={styles.unavailable} role="status">
        {t('settings.unavailable')}
      </p>
    )
  }
  const saving = state.status === 'saving'
  const dirty = state.dirty

  return (
    <div className={styles.form}>
      {!state.writable && (
        <p className={styles.readOnly} role="status">
          {t('settings.readOnly')}
        </p>
      )}
      <div className={styles.field}>
        <div className={styles.head}>
          <label className={styles.label} htmlFor="dih-input-history-max-entries">
            {t('settings.maxEntries')}
          </label>
          {state.overridden && (
            <button
              type="button"
              className={styles.reset}
              disabled={!state.writable}
              onClick={model.reset}
            >
              {t('settings.reset')}
            </button>
          )}
        </div>
        <input
          id="dih-input-history-max-entries"
          type="text"
          inputMode="numeric"
          className={state.invalid ? styles.input + ' ' + styles.inputInvalid : styles.input}
          value={state.maxEntriesText}
          disabled={!state.writable}
          onChange={(e) => model.setMaxEntriesText(e.target.value)}
        />
        <p className={state.invalid ? styles.invalid : styles.hint}>
          {state.invalid ? t('settings.invalid') : t('settings.hint')}
        </p>
      </div>
      <div className={styles.footer}>
        {state.status === 'error' && (
          <p className={styles.failed} role="status">
            {t('settings.saveFailed')}
          </p>
        )}
        <button
          type="button"
          className={styles.save}
          disabled={!dirty || saving || state.invalid}
          onClick={() => void model.save()}
        >
          {saving ? t('settings.saving') : t('settings.save')}
        </button>
      </div>
    </div>
  )
}
