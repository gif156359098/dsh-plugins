import type { McpServerEntry } from '../model.js'
import type { ServerStatus } from '../status-tracker.js'

const DOT_CLASS: Record<ServerStatus, string> = {
  online: 'dmm-dot dmm-dotOnline',
  offline: 'dmm-dot dmm-dotOffline',
  invalid: 'dmm-dot dmm-dotInvalid',
  unknown: 'dmm-dot dmm-dotUnknown',
}

export interface McpServerRowProps {
  entry: McpServerEntry
  /** 外部条目（dsh 全局配置）只读展示，无编辑/删除/开关 */
  external: boolean
  status: ServerStatus
  busy: boolean
  /** 配置文件解析失败等导致全局只读 */
  readOnly: boolean
  t: (key: string, params?: Record<string, string>) => string
  /** 导出成功提示（短暂展示，由父组件控制超时） */
  exported: boolean
  confirming: boolean
  onToggle(): void
  onEdit(): void
  onTest(): void
  onView(): void
  /** 接管：外部条目复制进托管区块（同 id），原条目被禁用 */
  onAdopt(): void
  onExport(): void
  onStartDelete(): void
  onCancelDelete(): void
  onConfirmDelete(): void
}

const STATUS_KEY: Record<ServerStatus, string> = {
  online: 'card.online',
  offline: 'card.offline',
  invalid: 'card.invalid',
  unknown: 'card.unknown',
}

/** 一行服务器：状态点 + 名称 + 徽标 + 开关（托管）+ 操作组（两段式删除）。 */
export function McpServerRow({
  entry,
  external,
  status,
  busy,
  readOnly,
  t,
  exported,
  confirming,
  onToggle,
  onEdit,
  onTest,
  onView,
  onAdopt,
  onExport,
  onStartDelete,
  onCancelDelete,
  onConfirmDelete,
}: McpServerRowProps): JSX.Element {
  const editable = !external && !readOnly
  return (
    <div className="dmm-row">
      <span className={DOT_CLASS[status]} title={t(STATUS_KEY[status])} aria-hidden="true" />
      <span className="dmm-serverName">{entry.serverName}</span>
      {external && <span className="dmm-badge">{t('card.external')}</span>}
      <span className="dmm-badge">{entry.transport}</span>
      {entry.disabled && <span className="dmm-badge">{t('card.disabled')}</span>}
      <span className="dmm-actions">
        {editable && (
          <input
            type="checkbox"
            className="dmm-switch"
            checked={!entry.disabled}
            aria-label={entry.disabled ? t('row.enable') : t('row.disable')}
            title={entry.disabled ? t('row.enable') : t('row.disable')}
            disabled={busy}
            onChange={onToggle}
          />
        )}
        {editable && (
          <button type="button" className="dmm-action" onClick={onEdit} disabled={busy}>
            {t('card.edit')}
          </button>
        )}
        {/* 只读（fileError）时仍保留测试按钮：测试连接是排查配置错误的唯一途径 */}
        <button type="button" className="dmm-action dmm-test" disabled={busy} onClick={onTest}>
          {t('card.test')}
        </button>
        {external && (
          <button type="button" className="dmm-action" onClick={onView} disabled={busy}>
            {t('card.view')}
          </button>
        )}
        {external && (
          <button
            type="button"
            className="dmm-action dmm-adopt"
            onClick={onAdopt}
            disabled={busy}
            title={t('row.adoptHint')}
          >
            {t('card.adopt')}
          </button>
        )}
        {editable && (
          <button type="button" className="dmm-action" onClick={onExport} disabled={busy}>
            {t('card.export')}
          </button>
        )}
        {editable &&
          (confirming ? (
            <span className="dmm-confirmBar">
              <span className="dmm-confirmText">{t('row.confirmDelete')}</span>
              <button
                type="button"
                className="dmm-action dmm-danger"
                onClick={onConfirmDelete}
                disabled={busy}
              >
                {t('card.delete')}
              </button>
              <button type="button" className="dmm-action" onClick={onCancelDelete} disabled={busy}>
                {t('row.cancelDelete')}
              </button>
            </span>
          ) : (
            <button
              type="button"
              className="dmm-action dmm-danger"
              onClick={onStartDelete}
              disabled={busy}
            >
              {t('card.delete')}
            </button>
          ))}
      </span>
      {exported && <span className="dmm-exported">{t('card.exported')}</span>}
    </div>
  )
}
