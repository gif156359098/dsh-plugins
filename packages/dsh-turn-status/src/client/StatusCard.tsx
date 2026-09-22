import { useMemo, useState, useSyncExternalStore } from 'react'
import type { ConfigForm } from '@deepseek-ai/dsh-client-ui-settings/client'
import { createCardModel } from './card-model.js'
import { parsePhrases } from './phrases.js'
import { GenerateDialog } from './generate-dialog.js'
import styles from './card.module.css'

export interface StatusCardProps {
  /**
   * 页面索取的视图。`plugins.bundle.config` 只在 `page` 请求（表单本体）；
   * 保留该参数是为了对齐官方 `PluginConfigViewProps` 契约。
   */
  view?: 'summary' | 'page'
  /**
   * Injected by the slot registration: ctx.configForms.get('dsh-turn-status')。
   * 保留自绘表单（而不用官方 SettingsValueField）的原因：官方控件只有「文本/数字/
   * 密钥」三种形态，表达不了本卡片的布尔开关与多行短语列表（每行一条）。
   */
  scope: ConfigForm<unknown>
  /** Injected by the slot registration: ctx.locale.bind(NS) widened to (key: string) => string */
  t: (key: string) => string
  /** Injected by the slot registration: active locale narrowed to the generate API vocabulary. */
  locale: 'zh' | 'en'
}

/**
 * 渲染 turn-status 插件的配置表单。
 *
 * 0.1.6-alpha.2 契约：插件自带的配置注册进侧栏「插件」页的 `plugins.bundle.config`，
 * 显示在组合包页面的描述与行之间；页面负责标题、图标与面包屑，这里只提供表单本体
 * 与保存控件（官方 PluginConfigForm 同构）。官方表单没有「放弃修改」控件 ——
 * 离开页面即丢弃全部暂存编辑，故模型随本组件挂载/卸载生灭。
 */
export function StatusCard({ view, scope, t, locale }: StatusCardProps) {
  const model = useMemo(() => createCardModel(scope, locale), [scope, locale])
  const state = useSyncExternalStore(model.subscribe, model.getSnapshot)
  const [dialogOpen, setDialogOpen] = useState(false)
  // 组合包配置只被索取 page 视图；summary 由页面自绘的标题承担，这里保持无输出
  if (view === 'summary') return null
  // 命名空间未就绪（host 未加载/未启用）：官方以 unavailable 文案占位，不渲染无人接收的字段
  if (!state.ready) {
    return (
      <p className={styles.unavailable} role="status">
        {t('card.unavailable')}
      </p>
    )
  }
  const saving = state.status === 'saving'
  const dirty = state.dirty

  return (
    <div className={styles.form}>
      {!state.writable && (
        <p className={styles.readOnly} role="status">
          {t('card.readOnly')}
        </p>
      )}
      <div className={styles.field}>
        <div className={styles.head}>
          <label className={styles.checkRow} htmlFor="dts-turn-status-enabled">
            <input
              id="dts-turn-status-enabled"
              type="checkbox"
              checked={state.enabled}
              disabled={!state.writable}
              onChange={(e) => model.setEnabled(e.target.checked)}
            />
            {t('card.enabled')}
          </label>
          {state.enabledOverridden && (
            <span className={styles.badges}>
              <span className={styles.badge}>{t('card.overridden')}</span>
              <button
                type="button"
                className={styles.reset}
                disabled={!state.writable}
                onClick={model.resetEnabled}
              >
                {t('card.reset')}
              </button>
            </span>
          )}
        </div>
      </div>
      <div className={styles.field}>
        <div className={styles.head}>
          <label className={styles.label} htmlFor="dts-turn-status-phrases">
            {t('card.phrases')}
          </label>
          {state.phrasesOverridden && (
            <span className={styles.badges}>
              <span className={styles.badge}>{t('card.overridden')}</span>
              <button
                type="button"
                className={styles.reset}
                disabled={!state.writable}
                onClick={model.resetPhrases}
              >
                {t('card.reset')}
              </button>
            </span>
          )}
          <button
            type="button"
            className={styles.gen}
            disabled={!state.writable}
            onClick={() => setDialogOpen(true)}
          >
            ✨ {t('card.generate')}
          </button>
        </div>
        <textarea
          id="dts-turn-status-phrases"
          className={styles.textarea}
          value={state.phrasesText}
          disabled={!state.writable}
          onChange={(e) => model.setPhrasesText(e.target.value)}
        />
        <p className={styles.hint}>
          {state.usingBuiltinPhrases ? t('card.phrasesBuiltinHint') : t('card.phrasesHint')}
        </p>
      </div>
      <div className={styles.field}>
        <div className={styles.head}>
          <label className={styles.label} htmlFor="dts-turn-status-interval">
            {t('card.interval')}
          </label>
          {state.intervalOverridden && (
            <span className={styles.badges}>
              <span className={styles.badge}>{t('card.overridden')}</span>
              <button
                type="button"
                className={styles.reset}
                disabled={!state.writable}
                onClick={model.resetInterval}
              >
                {t('card.reset')}
              </button>
            </span>
          )}
        </div>
        <input
          id="dts-turn-status-interval"
          type="text"
          inputMode="numeric"
          className={
            state.refreshIntervalInvalid ? styles.input + ' ' + styles.inputInvalid : styles.input
          }
          value={state.refreshIntervalText}
          disabled={!state.writable}
          onChange={(e) => model.setRefreshIntervalText(e.target.value)}
        />
        <p className={state.refreshIntervalInvalid ? styles.invalid : styles.hint}>
          {state.refreshIntervalInvalid ? t('card.intervalInvalid') : t('card.intervalHint')}
        </p>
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
          disabled={!dirty || saving || state.refreshIntervalInvalid}
          onClick={() => void model.save()}
        >
          {saving ? t('card.saving') : t('card.save')}
        </button>
      </div>
      {dialogOpen && (
        <GenerateDialog
          locale={locale}
          t={t}
          existingCount={parsePhrases(state.phrasesText).length}
          onUse={(phrases) => model.setPhrasesText(phrases.join('\n'))}
          onClose={() => setDialogOpen(false)}
        />
      )}
    </div>
  )
}
