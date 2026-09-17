import { useMemo, useState, useSyncExternalStore } from 'react'
import type { SettingsScope } from '@deepseek-ai/dsh-client-ui-settings/client'
import { createCardModel } from './card-model.js'
import { parsePhrases } from './phrases.js'
import { GenerateDialog } from './generate-dialog.js'
import styles from './card.module.css'

export interface StatusCardProps {
  /** Injected by the slot registration: settingsScope.bind({ namespace: 'turn-status' }) */
  scope: SettingsScope<unknown>
  /** Injected by the slot registration: ctx.locale.bind(NS) widened to (key: string) => string */
  t: (key: string) => string
  /** Injected by the slot registration: active locale narrowed to the generate API vocabulary. */
  locale: 'zh' | 'en'
}

/**
 * Render the turn-status plugin settings card into the official
 * `settings.plugin.item` list (a <ul> whose items are <li> cards):
 * collapsed by default, disclosing the fields + save row in place — the same
 * chrome as the built-in Shell / Agent loop / Web search cards.
 */
export function StatusCard({ scope, t, locale }: StatusCardProps) {
  const model = useMemo(() => createCardModel(scope, locale), [scope, locale])
  const state = useSyncExternalStore(model.subscribe, model.getSnapshot)
  const [open, setOpen] = useState(true)
  const [dialogOpen, setDialogOpen] = useState(false)
  // 命名空间未就绪（host 未加载/未启用）时静默不渲染（官方 PluginCard 同款行为）
  if (!state.ready) return null
  const title = t('card.title')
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
            <span className={styles.description}>{t('card.description')}</span>
          </span>
          {dirty && <span className={styles.pending}>{t('card.unsaved')}</span>}
          {/* ic_ds_chevron_down_outline_14 — pixel-identical to the official
            IconChevronDownOutline14 (dsh-client-ui-primitives), inlined so the
            plugin bundle stays dependency-free. */}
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
                  state.refreshIntervalInvalid
                    ? styles.input + ' ' + styles.inputInvalid
                    : styles.input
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
        {dialogOpen && (
          <GenerateDialog
            locale={locale}
            t={t}
            existingCount={parsePhrases(state.phrasesText).length}
            onUse={(phrases) => model.setPhrasesText(phrases.join('\n'))}
            onClose={() => setDialogOpen(false)}
          />
        )}
      </li>
    </ul>
  )
}
