import { useMemo, useSyncExternalStore } from 'react'
import type { CSSProperties } from 'react'
import type { SettingsScope } from '@deepseek-ai/dsh-client-runtime/client'
import { createCardModel } from './card-model.js'

export interface StatusCardProps {
  /** Injected by the slot registration: settingsScope.bind({ namespace: 'turn-status' }) */
  scope: SettingsScope<unknown>
  /** Injected by the slot registration: ctx.locale.bind(NS) widened to (key: string) => string */
  t: (key: string) => string
}

const row: CSSProperties = { display: 'flex', flexDirection: 'column', gap: 8, padding: '16px 0', borderBottom: '1px solid var(--dsw-alias-border-l2)' }
const label: CSSProperties = { color: 'var(--dsw-alias-label-primary)', fontSize: 14, lineHeight: 22 }
const textarea: CSSProperties = { minHeight: 120, fontFamily: 'monospace', fontSize: 13, color: 'var(--dsw-alias-label-primary)', background: 'var(--dsw-alias-bg-module-platform)', border: '1px solid var(--dsw-alias-border-l2)', borderRadius: 6, padding: 8, resize: 'vertical' }
const button: CSSProperties = { background: 'var(--dsw-alias-bg-module-platform)', height: 36, font: 'inherit', color: 'var(--dsw-alias-label-primary)', cursor: 'pointer', border: 'none', borderRadius: 18, padding: '0 14px', fontSize: 14, lineHeight: 22 }
const badge: CSSProperties = { background: 'var(--dsw-alias-bg-module-platform)', color: 'var(--dsw-alias-label-secondary)', borderRadius: 999, padding: '1px 8px', fontSize: 11, lineHeight: '17px', whiteSpace: 'nowrap' }

export function StatusCard({ scope, t }: StatusCardProps) {
  const model = useMemo(() => createCardModel(scope), [scope])
  const state = useSyncExternalStore(model.subscribe, model.getSnapshot)
  // 命名空间未就绪（host 未加载/未启用）时静默不渲染
  if (!state.ready) return null
  return (
    <div style={row}>
      <div style={label}>{t('card.title')}</div>
      <label style={{ ...label, display: 'flex', alignItems: 'center', gap: 8 }}>
        <input type="checkbox" checked={state.enabled} disabled={!state.writable} onChange={(e) => model.setEnabled(e.target.checked)} />
        {t('card.enabled')}
        {state.enabledOverridden && <span style={badge}>{t('card.overridden')}</span>}
      </label>
      <div style={{ ...label, display: 'flex', alignItems: 'center', gap: 8 }}>
        {t('card.phrases')}
        {state.phrasesOverridden && <span style={badge}>{t('card.overridden')}</span>}
      </div>
      <textarea style={textarea} value={state.phrasesText} disabled={!state.writable} onChange={(e) => model.setPhrasesText(e.target.value)} />
      <div style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
        <button style={button} disabled={!state.writable} onClick={() => void model.save()}>{t('card.save')}</button>
        <button style={button} disabled={!state.writable} onClick={model.reset}>{t('card.reset')}</button>
        <button style={button} disabled={!state.writable} onClick={model.discard}>{t('card.discard')}</button>
        {state.status !== '' && (
          <span style={{ color: 'var(--dsw-alias-label-secondary)', fontSize: 12 }}>
            {t(state.status === 'error' ? 'card.error' : state.status === 'saved' ? 'card.saved' : 'card.saving')}
          </span>
        )}
      </div>
    </div>
  )
}
