import { useMemo, useState, useSyncExternalStore } from 'react'
import { createTimelineCardModel, type SettingsScopeLike } from './card-model.js'
import styles from './card.module.css'

export interface TimelineCardProps {
  /** Injected by the slot registration: settingsScope.bind({ namespace: 'chat-timeline' }) */
  scope: SettingsScopeLike
  /** Injected by the slot registration: ctx.locale.bind(NS) widened to (key: string) => string */
  t: (key: string) => string
}

/**
 * Render the chat-timeline settings card into the official
 * `settings.plugin.item` list — the same chrome as the built-in cards
 * (collapsed by default, fields + save row in place).
 */
export function TimelineCard({ scope, t }: TimelineCardProps) {
  const model = useMemo(() => createTimelineCardModel(scope), [scope])
  const state = useSyncExternalStore(model.subscribe, model.getSnapshot)
  const [open, setOpen] = useState(false)
  // 命名空间未就绪（host 未加载/未启用）时静默不渲染（官方 PluginCard 同款行为）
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
        {/* ic_ds_chevron_down_outline_14 — pixel-identical to the official
            IconChevronDownOutline14, inlined so the plugin bundle stays
            dependency-free. */}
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
              <label className={styles.checkRow} htmlFor="dct-chat-timeline-enabled">
                <input
                  id="dct-chat-timeline-enabled"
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
              <span className={styles.label}>{t('card.side')}</span>
              {state.sideOverridden && (
                <span className={styles.badges}>
                  <span className={styles.badge}>{t('card.overridden')}</span>
                  <button
                    type="button"
                    className={styles.reset}
                    disabled={!state.writable}
                    onClick={model.resetSide}
                  >
                    {t('card.reset')}
                  </button>
                </span>
              )}
            </div>
            <label className={styles.checkRow} htmlFor="dct-chat-timeline-side-left">
              <input
                id="dct-chat-timeline-side-left"
                type="radio"
                name="dct-chat-timeline-side"
                checked={state.side === 'left'}
                disabled={!state.writable}
                onChange={() => model.setSide('left')}
              />
              {t('card.sideLeft')}
            </label>
            <label className={styles.checkRow} htmlFor="dct-chat-timeline-side-right">
              <input
                id="dct-chat-timeline-side-right"
                type="radio"
                name="dct-chat-timeline-side"
                checked={state.side === 'right'}
                disabled={!state.writable}
                onChange={() => model.setSide('right')}
              />
              {t('card.sideRight')}
            </label>
            <p className={styles.hint}>{t('card.sideHint')}</p>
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
