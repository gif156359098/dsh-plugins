import { useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react'
import type { McpApi } from './api.js'
import { createListModel } from './list-model.js'
import { McpEntryModal } from './McpEntryModal.js'
import { EntryEditor } from './EntryEditor.js'
import { McpServerRow } from './McpServerRow.js'
import { McpTestDialog } from './McpTestDialog.js'
import { McpViewDialog } from './McpViewDialog.js'
import type { McpServerEntry } from '../model.js'
import { ensureCardStyles } from './card-styles.js'

// The section chrome mirrors the official ui-settings PluginsSettingsSection
// (see card-styles.ts for why); inject its stylesheet once, before render.
ensureCardStyles()

export interface McpSettingsSectionProps {
  /** Owner share (SettingsSectionOwnerProps): close the settings panel. */
  close: () => void
  /** 命名空间就绪判定：status !== 'ready' 时静默不渲染（官方 section 同款行为） */
  scope: {
    getSnapshot(): { status: string }
    subscribe(fn: () => void): () => void
  }
  /** Injected by the slot registration: ctx.locale.bind(NS) widened to (key: string) => string. */
  t: (key: string, params?: Record<string, string>) => string
  /** Injected by the slot registration: fetch-backed MCP manager API. */
  api: McpApi
  /** Active locale, forwarded to the entry editor (tool list separator). */
  locale: 'zh' | 'en'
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
 * The dsh-mcp-manager settings page, mounted as a `settings.section` entry
 * (sidebar nav "MCP servers"): toolbar + managed list + external read-only
 * list. Add/edit open a modal (EntryEditor inside McpEntryModal); test
 * results and external details open their own modals (McpTestDialog /
 * McpViewDialog) so the list rows stay compact; delete is a two-stage
 * inline confirm.
 */
export function McpSettingsSection({ scope, t, api, locale }: McpSettingsSectionProps) {
  // rc.2 起 settingsScope 的 getSnapshot/subscribe 是类原型方法（依赖 this），
  // 直接裸引用传给 useSyncExternalStore 会丢失 this 绑定导致崩溃
  // （"Cannot read properties of undefined (reading 'store')"）；闭包包装保持绑定。
  const scopeState = useSyncExternalStore(
    (fn) => scope.subscribe(fn),
    () => scope.getSnapshot(),
  )
  const model = useMemo(() => createListModel(api), [api])
  const snapshot = useSyncExternalStore(model.subscribe, model.getSnapshot)
  const [exportedId, setExportedId] = useState<string | null>(null)
  const [testingId, setTestingId] = useState<string | null>(null)
  const [viewedEntry, setViewedEntry] = useState<McpServerEntry | null>(null)
  const [confirmingId, setConfirmingId] = useState<string | null>(null)
  const exportedTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined)

  // 命名空间未就绪（host 未加载/未启用）时静默不渲染（官方 section 同款行为）
  const ready = scopeState.status === 'ready'

  useEffect(() => {
    if (!ready) return undefined
    void model.refresh()
    model.startPolling()
    return () => model.stopPolling()
  }, [ready, model])

  // 卸载时清理导出提示定时器
  useEffect(() => {
    return () => {
      if (exportedTimer.current !== undefined) clearTimeout(exportedTimer.current)
    }
  }, [])

  if (!ready) return null

  const readOnly = snapshot.fileError !== undefined
  const managed = snapshot.managed
  const external = snapshot.external
  const editing = snapshot.editing
  const allEntries = [...managed, ...external]
  const testingEntry = testingId === null ? undefined : allEntries.find((e) => e.id === testingId)
  const testResult =
    snapshot.testResult !== undefined && snapshot.testResult.id === testingId
      ? snapshot.testResult
      : undefined

  return (
    <div className="dmm-section">
      <h2 className="dmm-heading">{t('nav')}</h2>
      <p className="dmm-intro">{t('section.intro')}</p>
      {snapshot.fileError !== undefined && (
        <p className="dmm-fileError" role="alert">
          {t('card.fileError', { message: snapshot.fileError })}
        </p>
      )}
      <div className="dmm-toolbar">
        <span className="dmm-groupLabel">{t('section.managed')}</span>
        {!readOnly && (
          <button
            type="button"
            className="dmm-primaryBtn"
            onClick={model.beginAdd}
            disabled={snapshot.busy}
          >
            {t('card.add')}
          </button>
        )}
      </div>
      <div className="dmm-listBox">
        {managed.length === 0 && <p className="dmm-empty">{t('section.emptyManaged')}</p>}
        {managed.map((entry) => (
          <McpServerRow
            key={entry.id}
            entry={entry}
            external={false}
            status={snapshot.statuses[entry.id] ?? 'unknown'}
            busy={snapshot.busy}
            readOnly={readOnly}
            t={t}
            exported={exportedId === entry.id}
            confirming={confirmingId === entry.id}
            onToggle={() => void model.save({ ...entry, disabled: !entry.disabled })}
            onEdit={() => model.beginEdit(entry)}
            onTest={() => {
              setTestingId(entry.id)
              void model.test(entry)
            }}
            onView={() => {}}
            onAdopt={() => {}}
            onExport={() => {
              void copyEntry(entry).then((ok) => {
                if (!ok) return
                setExportedId(entry.id)
                if (exportedTimer.current !== undefined) clearTimeout(exportedTimer.current)
                exportedTimer.current = setTimeout(() => setExportedId(null), 2000)
              })
            }}
            onStartDelete={() => setConfirmingId(entry.id)}
            onCancelDelete={() => setConfirmingId(null)}
            onConfirmDelete={() => {
              setConfirmingId(null)
              void model.remove(entry.id)
            }}
          />
        ))}
      </div>
      {external.length > 0 && (
        <>
          <span className="dmm-groupLabel">{t('section.externalGroup')}</span>
          <div className="dmm-listBox">
            {external.map((entry) => (
              <McpServerRow
                key={entry.id}
                entry={entry}
                external
                status={snapshot.statuses[entry.id] ?? 'unknown'}
                busy={snapshot.busy}
                readOnly
                t={t}
                exported={false}
                confirming={false}
                onToggle={() => {}}
                onEdit={() => {}}
                onTest={() => {
                  setTestingId(entry.id)
                  void model.test(entry)
                }}
                onView={() => setViewedEntry(entry)}
                onAdopt={() => void model.adopt(entry.id)}
                onExport={() => {}}
                onStartDelete={() => {}}
                onCancelDelete={() => {}}
                onConfirmDelete={() => {}}
              />
            ))}
          </div>
        </>
      )}
      {editing !== null && (
        <McpEntryModal
          title={t(editing.kind === 'new' ? 'editor.new' : 'editor.edit')}
          closeLabel={t('modal.close')}
          busy={snapshot.busy}
          onClose={model.cancelEdit}
        >
          <EntryEditor
            entry={editing.kind === 'new' ? null : editing.entry}
            existingIds={allEntries.map((e) => e.id)}
            existingServerNames={allEntries.map((e) => e.serverName)}
            t={t}
            busy={snapshot.busy}
            locale={locale}
            onSave={(e) => void model.save(e)}
            onCancel={model.cancelEdit}
            onTest={async (entry) => {
              const r = await api.test(entry)
              return r.ok
                ? { ok: r.value.ok, tools: r.value.tools, error: r.value.error }
                : { ok: false, error: r.error.message }
            }}
          />
        </McpEntryModal>
      )}
      {testingEntry !== undefined && (
        <McpTestDialog
          serverName={testingEntry.serverName}
          result={testResult}
          t={t}
          onClose={() => setTestingId(null)}
        />
      )}
      {viewedEntry !== null && (
        <McpViewDialog
          entry={viewedEntry}
          t={t}
          locale={locale}
          onClose={() => setViewedEntry(null)}
        />
      )}
      {snapshot.errorMessage !== undefined && (
        <p className="dmm-failed" role="status">
          {t('card.saveFailed', { message: snapshot.errorMessage })}
        </p>
      )}
    </div>
  )
}
