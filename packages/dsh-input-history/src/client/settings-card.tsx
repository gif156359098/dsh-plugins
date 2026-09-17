/**
 * 输入历史设置卡片（官方 PluginCard 同构：collapsed 默认、展开显示字段行
 * + footer 保存/撤销；样式镜像 card.module.css + fields.module.css）。
 */
import { useMemo, useState, useSyncExternalStore } from 'react'
import type { SettingsScope } from '@deepseek-ai/dsh-client-ui-settings/client'
import { createSettingsModel, type SettingsModelSnapshot } from './settings-model.js'
import styles from './settings-card.module.css'

export interface SettingsCardProps {
  /** Injected by the slot registration: settingsScope.bind({ namespace: 'input-history' }) */
  scope: SettingsScope<unknown>
  /** Injected by the slot registration: ctx.locale.bind(NS) widened to (key: string) => string */
  t: (key: string) => string
}

export function SettingsCard({ scope, t }: SettingsCardProps) {
  const model = useMemo(() => createSettingsModel(scope), [scope])
  const state = useSyncExternalStore<SettingsModelSnapshot>(model.subscribe, model.getSnapshot)
  const [open, setOpen] = useState(true)
  if (!state.ready) return null
  const title = t('settings.title')
  const saving = state.status === 'saving'
  const dirty = state.dirty

  return (
    <ul className={styles.list}>
      <li className={open ? styles.card + ' ' + styles.cardOpen : styles.card}>
        <button
          type="button"
          className={styles.header}
          aria-expanded={open}
          aria-label={`${t(open ? 'card.collapse' : 'card.expand')}: ${title}`}
          onClick={() => setOpen(!open)}
        >
          <span className={styles.headText}>
            <span className={styles.name}>{title}</span>
            <span className={styles.description}>{t('settings.description')}</span>
          </span>
          {dirty && <span className={styles.pending}>{t('settings.unsaved')}</span>}
          <svg
            className={open ? styles.chevron + ' ' + styles.chevronOpen : styles.chevron}
            width={14}
            height={14}
            viewBox="0 0 14 14"
            fill="none"
            xmlns="http://www.w3.org/2000/svg"
            aria-hidden="true"
          >
            <path
              d="M11.8486 5.5L11.4238 5.92383L8.69727 8.65137C8.44157 8.90706 8.21562 9.13382 8.01172 9.29785C7.79912 9.46883 7.55595 9.61756 7.25 9.66602C7.08435 9.69222 6.91565 9.69222 6.75 9.66602C6.44405 9.61756 6.20088 9.46883 5.98828 9.29785C5.78438 9.13382 5.55843 9.06706 5.30273 8.65137L2.57617 5.92383L2.15137 5.5L3 4.65137L3.42383 5.07617L6.15137 7.80273C6.42595 8.07732 6.59876 8.24849 6.74023 8.3623C6.87291 8.46904 6.92272 8.47813 6.9375 8.48047C6.97895 8.48703 7.02105 8.48703 7.0625 8.48047C7.07728 8.47813 7.12709 8.46904 7.25977 8.3623C7.40124 8.24849 7.57405 8.07732 7.84863 7.80273L10.5762 5.07617L11 4.65137L11.8486 5.5Z"
              fill="currentColor"
            />
          </svg>
        </button>
        {open && (
          <div className={styles.body}>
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
                className={styles.discard}
                disabled={!dirty || saving}
                onClick={model.discard}
              >
                {t('settings.discard')}
              </button>
              <button
                type="button"
                className={styles.save}
                disabled={!dirty || saving}
                onClick={() => void model.save()}
              >
                {saving ? t('settings.saving') : t('settings.save')}
              </button>
            </div>
          </div>
        )}
      </li>
    </ul>
  )
}
