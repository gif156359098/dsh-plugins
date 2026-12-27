import { useMemo, useState, useSyncExternalStore } from 'react'
import type { ConfigForm } from '@deepseek-ai/dsh-client-ui-settings/client'
import {
  Button,
  SettingsForm,
  SettingsValueField,
  Switch,
  Tag,
} from '@deepseek-ai/dsh-client-ui-primitives/client'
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
  /** Injected by the slot registration: ctx.configForms.get('dsh-turn-status')。 */
  scope: ConfigForm<unknown>
  /** Injected by the slot registration: ctx.locale.bind(NS) widened to (key: string) => string */
  t: (key: string) => string
  /** Injected by the slot registration: active locale narrowed to the generate API vocabulary. */
  locale: 'zh' | 'en'
}

/**
 * 渲染 turn-status 插件的配置表单。
 *
 * 外壳交给官方 primitives 的 SettingsForm，字段优先复用 SettingsValueField；
 * 布尔开关与多行短语列表用官方 Switch / Button / Tag + 同构字段行承载。
 * 页面负责标题、图标与面包屑，这里只提供表单本体；官方契约是「只有保存才写入，
 * 离开页面即丢弃全部暂存编辑」，故模型随组件挂载/卸载生灭。
 */
export function StatusCard({ view, scope, t, locale }: StatusCardProps) {
  const model = useMemo(() => createCardModel(scope, locale), [scope, locale])
  const state = useSyncExternalStore(model.subscribe, model.getSnapshot)
  const [dialogOpen, setDialogOpen] = useState(false)
  // 组合包配置只被索取 page 视图；summary 由页面自绘的标题承担，这里保持无输出
  if (view === 'summary') return null

  const saving = state.status === 'saving'

  return (
    <>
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
          invalid: state.refreshIntervalInvalid,
          saving,
          failed: state.status === 'error',
        }}
        onSave={() => void model.save()}
        onDiscard={model.discard}
      >
        <div className={styles.form}>
          <div className={styles.field}>
            <div className={styles.head}>
              <span className={styles.label}>{t('card.enabled')}</span>
              {state.enabledOverridden && (
                <span className={styles.badges}>
                  <Tag tone="neutral">{t('card.overridden')}</Tag>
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
            <div className={styles.control}>
              <Switch
                checked={state.enabled}
                label={t('card.enabled')}
                disabled={!state.writable}
                onChange={model.setEnabled}
              />
            </div>
          </div>
          <div className={styles.field}>
            <div className={styles.head}>
              <label className={styles.label} htmlFor="dts-turn-status-phrases">
                {t('card.phrases')}
              </label>
              {state.phrasesOverridden && (
                <span className={styles.badges}>
                  <Tag tone="neutral">{t('card.overridden')}</Tag>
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
              <Button
                variant="outline"
                size="sm"
                data-dts-generate=""
                disabled={!state.writable}
                onClick={() => setDialogOpen(true)}
              >
                {t('card.generate')}
              </Button>
            </div>
            <textarea
              id="dts-turn-status-phrases"
              className={styles.textarea}
              aria-describedby="dts-turn-status-phrases-hint"
              value={state.phrasesText}
              disabled={!state.writable}
              onChange={(e) => model.setPhrasesText(e.target.value)}
            />
            <p className={styles.hint} id="dts-turn-status-phrases-hint">
              {state.usingBuiltinPhrases ? t('card.phrasesBuiltinHint') : t('card.phrasesHint')}
            </p>
          </div>
          <SettingsValueField
            id="dts-turn-status-interval"
            label={t('card.interval')}
            hint={t('card.intervalHint')}
            text={state.refreshIntervalText}
            overridden={state.intervalOverridden}
            invalid={state.refreshIntervalInvalid}
            overriddenLabel={t('card.overridden')}
            resetLabel={t('card.reset')}
            invalidLabel={t('card.intervalInvalid')}
            disabled={!state.writable}
            numeric
            onEdit={model.setRefreshIntervalText}
            onReset={model.resetInterval}
          />
        </div>
      </SettingsForm>
      {dialogOpen && (
        <GenerateDialog
          locale={locale}
          t={t}
          existingCount={parsePhrases(state.phrasesText).length}
          onUse={(phrases) => model.setPhrasesText(phrases.join('\n'))}
          onClose={() => setDialogOpen(false)}
        />
      )}
    </>
  )
}
