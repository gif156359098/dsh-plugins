import { useMemo, useState, useSyncExternalStore } from 'react'
import type { SettingsScope } from '@deepseek-ai/dsh-client-ui-settings/client'
import { createCardModel } from './card-model.js'
import styles from './card.module.css'

export interface AtFileSettingsCardProps {
  /** Injected by the slot registration: settingsScope.bind({ namespace: 'at-file' }) */
  scope: SettingsScope<unknown>
  /** Injected by the slot registration: ctx.locale.bind(NS) widened to (key: string) => string */
  t: (key: string) => string
}

/**
 * at-file 插件设置卡片（官方 settings.plugin.item <li> 卡片外观）：
 * enabled 总开关 + exclude 搜索排除清单。闭包模型订阅（不用裸 scope 方法，
 * 旧版 this 绑定丢失导致 slot ErrorBoundary 渲染 data-slot-error）。
 */
export function AtFileSettingsCard({ scope, t }: AtFileSettingsCardProps) {
  const model = useMemo(() => createCardModel(scope), [scope])
  const state = useSyncExternalStore(model.subscribe, model.getSnapshot)
  const [open, setOpen] = useState(false)
  if (!state.ready) return null
  const title = t('card.title')
  const saving = state.status === 'saving'
  const dirty = state.dirty

  return (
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
          <span className={styles.description}>{t('card.description')}</span>
        </span>
        {dirty && <span className={styles.pending}>{t('card.unsaved')}</span>}
        {/* ic_ds_chevron_down_outline_14 — 官方 IconChevronDownOutline14 同款 */}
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
            d="M11.8486 5.5L11.4238 5.92383L8.69727 8.65137C8.44157 8.90706 8.21562 9.13382 8.01172 9.29785C7.79912 9.46883 7.55595 9.61756 7.25 9.66602C7.08435 9.69222 6.91565 9.69222 6.75 9.66602C6.44405 9.61756 6.20088 9.46883 5.98828 9.29785C5.78438 9.13382 5.55843 8.90706 5.30273 8.65137L2.57617 5.92383L2.15137 5.5L3 4.65137L3.42383 5.07617L6.15137 7.80273C6.42595 8.07732 6.59876 8.24849 6.74023 8.3623C6.87291 8.46904 6.92272 8.47813 6.9375 8.48047C6.97895 8.48703 7.02105 8.48703 7.0625 8.48047C7.07728 8.47813 7.12709 8.46904 7.25977 8.3623C7.40124 8.24849 7.57405 8.07732 7.84863 7.80273L10.5762 5.07617L11 4.65137L11.8486 5.5Z"
            fill="currentColor"
          />
        </svg>
      </button>
      {open && (
        <div className={styles.body}>
          {!state.writable && (
            <p className={styles.readOnly} role="status">
              {t('card.readOnly')}
            </p>
          )}
          <div className={styles.field}>
            <div className={styles.head}>
              <label className={styles.checkRow} htmlFor="dsh-at-file-enabled">
                <input
                  id="dsh-at-file-enabled"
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
              <label className={styles.checkRow} htmlFor="dsh-at-file-include-dirs">
                <input
                  id="dsh-at-file-include-dirs"
                  type="checkbox"
                  checked={state.includeDirs}
                  disabled={!state.writable}
                  onChange={(e) => model.setIncludeDirs(e.target.checked)}
                />
                {t('card.includeDirs')}
              </label>
              {state.includeDirsOverridden && (
                <span className={styles.badges}>
                  <span className={styles.badge}>{t('card.overridden')}</span>
                  <button
                    type="button"
                    className={styles.reset}
                    disabled={!state.writable}
                    onClick={model.resetIncludeDirs}
                  >
                    {t('card.reset')}
                  </button>
                </span>
              )}
            </div>
          </div>
          <div className={styles.field}>
            <div className={styles.head}>
              <span className={styles.label}>{t('card.fastReject')}</span>
              {state.fastRejectOverridden && (
                <span className={styles.badges}>
                  <span className={styles.badge}>{t('card.overridden')}</span>
                  <button
                    type="button"
                    className={styles.reset}
                    disabled={!state.writable}
                    onClick={model.resetFastReject}
                  >
                    {t('card.reset')}
                  </button>
                </span>
              )}
            </div>
            <label className={styles.checkRow} htmlFor="dsh-at-file-fr-cjk">
              <input
                id="dsh-at-file-fr-cjk"
                type="checkbox"
                checked={state.fastReject.cjkProse.enabled}
                disabled={!state.writable}
                onChange={(e) => model.setFastReject({ cjkProse: { enabled: e.target.checked } })}
              />
              {t('card.fastRejectCjk')}
            </label>
            <label className={styles.checkRow} htmlFor="dsh-at-file-fr-minlen">
              <span className={styles.label}>{t('card.fastRejectMinLength')}</span>
              <input
                id="dsh-at-file-fr-minlen"
                type="number"
                min={1}
                max={200}
                value={state.fastReject.cjkProse.minLength}
                disabled={!state.writable}
                onChange={(e) =>
                  model.setFastReject({ cjkProse: { minLength: Number(e.target.value) } })
                }
              />
            </label>
            <label className={styles.checkRow} htmlFor="dsh-at-file-fr-dot">
              <input
                id="dsh-at-file-fr-dot"
                type="checkbox"
                checked={state.fastReject.cjkProse.dotExempt}
                disabled={!state.writable}
                onChange={(e) => model.setFastReject({ cjkProse: { dotExempt: e.target.checked } })}
              />
              {t('card.fastRejectDotExempt')}
            </label>
            <label className={styles.checkRow} htmlFor="dsh-at-file-fr-slash">
              <input
                id="dsh-at-file-fr-slash"
                type="checkbox"
                checked={state.fastReject.cjkProse.slashExempt}
                disabled={!state.writable}
                onChange={(e) =>
                  model.setFastReject({ cjkProse: { slashExempt: e.target.checked } })
                }
              />
              {t('card.fastRejectSlashExempt')}
            </label>
            <label className={styles.checkRow} htmlFor="dsh-at-file-fr-invalid">
              <input
                id="dsh-at-file-fr-invalid"
                type="checkbox"
                checked={state.fastReject.invalidChar.enabled}
                disabled={!state.writable}
                onChange={(e) =>
                  model.setFastReject({ invalidChar: { enabled: e.target.checked } })
                }
              />
              {t('card.fastRejectInvalidChar')}
            </label>
            <label className={styles.checkRow} htmlFor="dsh-at-file-fr-index">
              <input
                id="dsh-at-file-fr-index"
                type="checkbox"
                checked={state.fastReject.indexFastMiss.enabled}
                disabled={!state.writable}
                onChange={(e) =>
                  model.setFastReject({ indexFastMiss: { enabled: e.target.checked } })
                }
              />
              {t('card.fastRejectIndex')}
            </label>
            <label className={styles.checkRow} htmlFor="dsh-at-file-fr-segment">
              <input
                id="dsh-at-file-fr-segment"
                type="checkbox"
                checked={state.fastReject.segmentFastMiss.enabled}
                disabled={!state.writable}
                onChange={(e) =>
                  model.setFastReject({ segmentFastMiss: { enabled: e.target.checked } })
                }
              />
              {t('card.fastRejectSegment')}
            </label>
            <label className={styles.checkRow} htmlFor="dsh-at-file-fr-empty">
              <input
                id="dsh-at-file-fr-empty"
                type="checkbox"
                checked={state.fastReject.emptyQuery === 'require-input'}
                disabled={!state.writable}
                onChange={(e) =>
                  model.setFastReject({
                    emptyQuery: e.target.checked ? 'require-input' : 'show-all',
                  })
                }
              />
              {t('card.fastRejectEmptyQuery')}
            </label>
            <p className={styles.hint}>{t('card.fastRejectHint')}</p>
          </div>
          <div className={styles.field}>
            <div className={styles.head}>
              <label className={styles.label} htmlFor="dsh-at-file-exclude">
                {t('card.exclude')}
              </label>
              {state.excludeOverridden && (
                <span className={styles.badges}>
                  <span className={styles.badge}>{t('card.overridden')}</span>
                  <button
                    type="button"
                    className={styles.reset}
                    disabled={!state.writable}
                    onClick={model.resetExclude}
                  >
                    {t('card.reset')}
                  </button>
                </span>
              )}
            </div>
            <textarea
              id="dsh-at-file-exclude"
              className={styles.textarea}
              value={state.excludeText}
              disabled={!state.writable}
              onChange={(e) => model.setExcludeText(e.target.value)}
            />
            <p className={styles.hint}>{t('card.excludeHint')}</p>
          </div>
          <div className={styles.footer}>
            {state.status === 'error' && (
              <p className={styles.failed} role="status">
                {t('card.saveFailed')}
              </p>
            )}
            <button
              type="button"
              className={styles.discard}
              disabled={!dirty || saving}
              onClick={model.discard}
            >
              {t('card.discard')}
            </button>
            <button
              type="button"
              className={styles.save}
              disabled={!dirty || saving}
              onClick={() => void model.save()}
            >
              {saving ? t('card.saving') : t('card.save')}
            </button>
          </div>
        </div>
      )}
    </li>
  )
}
