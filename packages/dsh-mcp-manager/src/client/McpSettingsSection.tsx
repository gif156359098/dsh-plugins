import { useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react'
import type { McpApi } from './api.js'
import { createListModel } from './list-model.js'
import { McpEntryModal } from './McpEntryModal.js'
import { EntryEditor } from './EntryEditor.js'
import { McpServerRow } from './McpServerRow.js'
import { McpTestDialog } from './McpTestDialog.js'
import type { McpServerEntry } from '../model.js'
import styles from './mcp-section.module.css'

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
 * (sidebar nav "MCP servers"): toolbar + unified server list (all MCP servers
 * from ~/.dsh/cordis.patch.yml — managed and hand-written alike, no
 * managed/external distinction). Add/edit open a modal (EntryEditor inside
 * McpEntryModal); test results open McpTestDialog; delete is a two-stage
 * inline confirm. Saving an entry physically moves it into the managed block
 * so the config file never holds duplicate ids.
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
  /** 导出反馈（成功/失败），2s 后自动清除；行内以 status 提示 */
  const [exportNotice, setExportNotice] = useState<{ id: string; ok: boolean } | null>(null)
  const [testingId, setTestingId] = useState<string | null>(null)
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
  const entries = snapshot.entries
  const editing = snapshot.editing
  // 任一弹窗打开时行内操作全部挂起（行按钮在遮罩下，禁用以防键盘逃逸/弹窗叠加）
  const suspended = editing !== null || testingId !== null
  const testingEntry = testingId === null ? undefined : entries.find((e) => e.id === testingId)
  const testResult =
    snapshot.testResult !== undefined && snapshot.testResult.id === testingId
      ? snapshot.testResult
      : undefined

  return (
    <div className={styles.section}>
      <h2 className={styles.heading}>{t('nav')}</h2>
      <p className={styles.intro}>{t('section.intro')}</p>
      {snapshot.fileError !== undefined && (
        <p className={styles.fileError} role="alert">
          {t('card.fileError', { message: snapshot.fileError })}
        </p>
      )}
      <div className={styles.toolbar}>
        <span className={styles.groupLabel}>{t('section.list')}</span>
        {!readOnly && (
          <button
            type="button"
            className={styles.primaryBtn}
            onClick={model.beginAdd}
            disabled={snapshot.busy}
          >
            {t('card.add')}
          </button>
        )}
      </div>
      <div className={styles.listBox}>
        {entries.length === 0 && <p className={styles.empty}>{t('card.empty')}</p>}
        {entries.map((entry) => (
          <McpServerRow
            key={entry.id}
            entry={entry}
            status={snapshot.statuses[entry.id] ?? 'unknown'}
            busy={snapshot.busy}
            readOnly={readOnly}
            t={t}
            exported={exportNotice !== null && exportNotice.id === entry.id && exportNotice.ok}
            exportFailed={exportNotice !== null && exportNotice.id === entry.id && !exportNotice.ok}
            suspended={suspended}
            confirming={confirmingId === entry.id}
            onToggle={() => void model.save({ ...entry, disabled: !entry.disabled })}
            onEdit={() => model.beginEdit(entry)}
            onTest={() => {
              setTestingId(entry.id)
              void model.test(entry)
            }}
            onExport={() => {
              // 导出成功/失败均给出可见反馈（clipboard 被拒时用户能明白原因）
              void copyEntry(entry).then((ok) => {
                setExportNotice({ id: entry.id, ok })
                if (exportedTimer.current !== undefined) clearTimeout(exportedTimer.current)
                exportedTimer.current = setTimeout(() => setExportNotice(null), 2000)
              })
            }}
            onStartDelete={() => setConfirmingId(entry.id)}
            onCancelDelete={() => setConfirmingId(null)}
            onConfirmDelete={() => {
              // confirmingId 保持到删除完成：确认条内按钮显示「删除中…」反馈
              void model.remove(entry.id).finally(() => setConfirmingId(null))
            }}
          />
        ))}
      </div>
      {editing !== null && (
        <McpEntryModal
          title={t(editing.kind === 'new' ? 'editor.new' : 'editor.edit')}
          closeLabel={t('modal.close')}
          busy={snapshot.busy}
          onClose={model.cancelEdit}
        >
          <EntryEditor
            entry={editing.kind === 'new' ? null : editing.entry}
            existingIds={entries.map((e) => e.id)}
            existingServerNames={entries.map((e) => e.serverName)}
            t={t}
            busy={snapshot.busy}
            locale={locale}
            errorMessage={snapshot.errorMessage}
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
      {snapshot.errorMessage !== undefined && editing === null && (
        <p className={styles.failed} role="alert">
          {t('card.saveFailed', { message: snapshot.errorMessage })}
        </p>
      )}
    </div>
  )
}
