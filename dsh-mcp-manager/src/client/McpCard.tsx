import { useEffect, useMemo, useState, useSyncExternalStore } from 'react'
import type { McpApi } from './api.js'
import { createListModel } from './list-model.js'
import { EntryEditor } from './EntryEditor.js'
import type { McpServerEntry } from '../model.js'
import type { ServerStatus } from '../status-tracker.js'
import { ensureCardStyles } from './card-styles.js'

// The card chrome mirrors the official ui-plugin-config PluginCard (see
// card-styles.ts for why); inject its stylesheet once, before the card renders.
ensureCardStyles()

export interface McpCardProps {
  /** 命名空间就绪判定：status !== 'ready' 时静默不渲染（官方 PluginCard 同款行为） */
  scope: {
    getSnapshot(): { status: string }
    subscribe(fn: () => void): () => void
  }
  /** Injected by the slot registration: ctx.locale.bind(NS) widened to (key: string) => string. */
  t: (key: string, params?: Record<string, string>) => string
  /** Injected by the slot registration: fetch-backed MCP manager API. */
  api: McpApi
  /** Active locale, forwarded to the entry editor (Task 12). */
  locale: 'zh' | 'en'
}

const DOT_CLASS: Record<ServerStatus, string> = {
  online: 'dmm-dot dmm-dotOnline',
  offline: 'dmm-dot dmm-dotOffline',
  invalid: 'dmm-dot dmm-dotInvalid',
  unknown: 'dmm-dot dmm-dotUnknown',
}

/** 导出条目 JSON 到剪贴板；clipboard 不可用时静默跳过，不显示「已复制」提示。 */
async function copyEntry(entry: McpServerEntry): Promise<boolean> {
  if (navigator.clipboard === undefined) return false
  try {
    await navigator.clipboard.writeText(JSON.stringify(entry, null, 2))
    return true
  } catch {
    return false
  }
}

/**
 * Render the dsh-mcp-manager settings card into the official
 * `settings.plugin.item` list (a <ul> whose items are <li> cards):
 * collapsed by default, disclosing the server list, per-row actions and the
 * add/editor entry points — the same chrome as the built-in plugin cards.
 */
export function McpCard({ scope, t, api, locale }: McpCardProps) {
  const scopeState = useSyncExternalStore(scope.subscribe, scope.getSnapshot)
  const model = useMemo(() => createListModel(api), [api])
  const snapshot = useSyncExternalStore(model.subscribe, model.getSnapshot)
  const [open, setOpen] = useState(false)
  const [viewedId, setViewedId] = useState<string | null>(null)
  const [exportedId, setExportedId] = useState<string | null>(null)

  // 命名空间未就绪（host 未加载/未启用）时静默不渲染（官方 PluginCard 同款行为）
  const ready = scopeState.status === 'ready'

  useEffect(() => {
    if (!ready || !open) return undefined
    void model.refresh()
    model.startPolling()
    return () => model.stopPolling()
  }, [ready, open, model])

  if (!ready) return null

  const entries = [
    ...snapshot.managed.map((entry) => ({ entry, external: false })),
    ...snapshot.external.map((entry) => ({ entry, external: true })),
  ]
  const totalCount = entries.filter(({ entry }) => !entry.disabled).length
  const onlineCount = entries.filter(
    ({ entry }) => !entry.disabled && snapshot.statuses[entry.id] === 'online',
  ).length
  const readOnly = snapshot.fileError !== undefined
  const title = t('card.title')

  return (
    <li className={open ? 'dmm-card dmm-cardOpen' : 'dmm-card'}>
      <button
        type="button"
        className="dmm-header"
        aria-expanded={open}
        aria-label={`${t(open ? 'card.collapse' : 'card.expand')}: ${title}`}
        onClick={() => setOpen(!open)}
      >
        <span className="dmm-headText">
          <span className="dmm-name">{title}</span>
          <span className="dmm-description">{t('card.description')}</span>
        </span>
        {totalCount > 0 && (
          <span className="dmm-pending">
            {t('card.pendingOnline', { n: String(onlineCount), m: String(totalCount) })}
          </span>
        )}
        {/* ic_ds_chevron_down_outline_14 — pixel-identical to the official
            IconChevronDownOutline14 (dsh-client-ui-primitives), inlined so the
            plugin bundle stays dependency-free. */}
        <svg
          className={open ? 'dmm-chevron dmm-chevronOpen' : 'dmm-chevron'}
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
        <div className="dmm-body">
          {snapshot.fileError !== undefined && (
            <p className="dmm-fileError" role="alert">
              {t('card.fileError', { message: snapshot.fileError })}
            </p>
          )}
          {entries.map(({ entry, external }) => {
            const dot = DOT_CLASS[snapshot.statuses[entry.id] ?? 'unknown']
            const result = snapshot.testResult?.id === entry.id ? snapshot.testResult : undefined
            return (
              <div className="dmm-row" key={entry.id}>
                <span className={dot} aria-hidden="true" />
                <span className="dmm-serverName">{entry.serverName}</span>
                {external && <span className="dmm-badge">{t('card.external')}</span>}
                <span className="dmm-badge">{entry.transport}</span>
                {entry.disabled && <span className="dmm-badge">{t('card.disabled')}</span>}
                <span className="dmm-actions">
                  {!external && !readOnly && (
                    <button
                      type="button"
                      className="dmm-action"
                      onClick={() => model.beginEdit(entry)}
                    >
                      {t('card.edit')}
                    </button>
                  )}
                  {/* 只读（fileError）时仍保留测试按钮：测试连接是排查配置错误的唯一途径 */}
                  <button
                    type="button"
                    className="dmm-action dmm-test"
                    disabled={snapshot.busy}
                    onClick={() => void model.test(entry)}
                  >
                    {snapshot.busy ? t('card.testing') : t('card.test')}
                  </button>
                  {external && (
                    <button
                      type="button"
                      className="dmm-action"
                      onClick={() => setViewedId(viewedId === entry.id ? null : entry.id)}
                    >
                      {t('card.view')}
                    </button>
                  )}
                  {!external && !readOnly && (
                    <button
                      type="button"
                      className="dmm-action"
                      onClick={() => {
                        void copyEntry(entry).then((ok) => {
                          if (ok) setExportedId(entry.id)
                        })
                      }}
                    >
                      {t('card.export')}
                    </button>
                  )}
                  {!external && !readOnly && (
                    <button
                      type="button"
                      className="dmm-action"
                      onClick={() => {
                        if (window.confirm(t('card.deleteConfirm').replace('{id}', entry.id))) {
                          void model.remove(entry.id)
                        }
                      }}
                    >
                      {t('card.delete')}
                    </button>
                  )}
                </span>
                {exportedId === entry.id && (
                  <span className="dmm-testOk">{t('card.exported')}</span>
                )}
                {result !== undefined &&
                  (result.ok ? (
                    <span className="dmm-testOk">
                      {t('card.testOk', { n: String(result.tools?.length ?? 0) })}
                      {result.tools !== undefined && result.tools.length > 0 && (
                        <span className="dmm-tools">
                          {result.tools.join(locale === 'zh' ? '、' : ', ')}
                        </span>
                      )}
                    </span>
                  ) : (
                    <span className="dmm-testFail">
                      {t('card.testFail', { message: result.error ?? '' })}
                    </span>
                  ))}
                {external && viewedId === entry.id && (
                  <div className="dmm-view">
                    <p className="dmm-hint">
                      {t('form.transport')}: {entry.transport}
                    </p>
                    {entry.transport === 'stdio' ? (
                      <p className="dmm-hint">
                        {t('form.command')}: {entry.command}
                      </p>
                    ) : (
                      <p className="dmm-hint">
                        {t('form.url')}: {entry.url}
                      </p>
                    )}
                    <p className="dmm-hint">
                      {t('form.toolCallTimeoutMs')}: {entry.toolCallTimeoutMs}
                    </p>
                  </div>
                )}
                {snapshot.editing?.kind === 'edit' && snapshot.editing.entry.id === entry.id && (
                  <EntryEditor
                    entry={snapshot.editing.entry}
                    existingIds={entries.map(({ entry: e }) => e.id)}
                    existingServerNames={entries.map(({ entry: e }) => e.serverName)}
                    t={t}
                    busy={snapshot.busy}
                    onSave={(e) => void model.save(e)}
                    onCancel={model.cancelEdit}
                  />
                )}
              </div>
            )
          })}
          {entries.length === 0 && <p className="dmm-empty">{t('card.empty')}</p>}
          {!readOnly && (
            <button type="button" className="dmm-add" onClick={model.beginAdd}>
              {t('card.add')}
            </button>
          )}
          {snapshot.editing?.kind === 'new' && (
            <EntryEditor
              entry={null}
              existingIds={entries.map(({ entry: e }) => e.id)}
              existingServerNames={entries.map(({ entry: e }) => e.serverName)}
              t={t}
              busy={snapshot.busy}
              onSave={(e) => void model.save(e)}
              onCancel={model.cancelEdit}
            />
          )}
          <div className="dmm-footer">
            {snapshot.errorMessage !== undefined && (
              <p className="dmm-failed" role="status">
                {t('card.saveFailed', { message: snapshot.errorMessage })}
              </p>
            )}
            <button
              type="button"
              className="dmm-discard"
              disabled={snapshot.busy}
              onClick={() => setOpen(false)}
            >
              {t('card.collapse')}
            </button>
          </div>
        </div>
      )}
    </li>
  )
}
