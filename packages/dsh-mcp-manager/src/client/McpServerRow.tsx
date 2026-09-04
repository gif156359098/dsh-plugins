import type { McpServerEntry } from '../model.js'
import type { ServerStatus } from '../status-tracker.js'
import styles from './mcp-row.module.css'

const DOT_CLASS: Record<ServerStatus, string> = {
  online: styles.dot + ' ' + styles.dotOnline,
  offline: styles.dot + ' ' + styles.dotOffline,
  invalid: styles.dot + ' ' + styles.dotInvalid,
  unknown: styles.dot + ' ' + styles.dotUnknown,
}

export interface McpServerRowProps {
  entry: McpServerEntry
  status: ServerStatus
  busy: boolean
  /** 配置文件解析失败等导致全局只读 */
  readOnly: boolean
  t: (key: string, params?: Record<string, string>) => string
  /** 导出成功提示（短暂展示，由父组件控制超时） */
  exported: boolean
  /** 导出失败提示（剪贴板不可用/拒绝），与 exported 互斥 */
  exportFailed: boolean
  /** 弹窗（编辑/测试）打开时禁用行内全部操作，防止弹窗叠加与未保存输入丢失 */
  suspended: boolean
  confirming: boolean
  onToggle(): void
  onEdit(): void
  onTest(): void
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

/** 一行服务器：状态点 + 名称 + 徽标 + 开关 + 操作组（两段式删除）。 */
export function McpServerRow({
  entry,
  status,
  busy,
  readOnly,
  t,
  exported,
  exportFailed,
  suspended,
  confirming,
  onToggle,
  onEdit,
  onTest,
  onExport,
  onStartDelete,
  onCancelDelete,
  onConfirmDelete,
}: McpServerRowProps): JSX.Element {
  const editable = !readOnly
  return (
    <div className={styles.row}>
      {/* 状态点纯装饰（title 给鼠标提示）；sr-only 文本承载状态语义（SR 播报） */}
      <span className={DOT_CLASS[status]} title={t(STATUS_KEY[status])} aria-hidden="true" />
      <span className={styles.srOnly}>{t(STATUS_KEY[status])}</span>
      <span className={styles.serverName}>{entry.serverName}</span>
      <span className={styles.badge}>{entry.transport}</span>
      {entry.disabled && <span className={styles.badge}>{t('card.disabled')}</span>}
      <span className={styles.actions}>
        {editable && (
          <input
            type="checkbox"
            className={styles.switch}
            checked={!entry.disabled}
            aria-label={entry.disabled ? t('row.enable') : t('row.disable')}
            title={entry.disabled ? t('row.enable') : t('row.disable')}
            disabled={busy || suspended}
            onChange={onToggle}
          />
        )}
        {editable && (
          <button
            type="button"
            className={styles.action}
            onClick={onEdit}
            disabled={busy || suspended}
          >
            {t('card.edit')}
          </button>
        )}
        {/* 只读（fileError）时仍保留测试按钮：测试连接是排查配置错误的唯一途径 */}
        <button
          type="button"
          className={styles.action + ' dmm-test'}
          disabled={busy || suspended}
          onClick={onTest}
        >
          {t('card.test')}
        </button>
        {editable && (
          <button
            type="button"
            className={styles.action}
            onClick={onExport}
            disabled={busy || suspended}
          >
            {t('card.export')}
          </button>
        )}
        {editable &&
          (confirming ? (
            <span className={styles.confirmBar}>
              <span className={styles.confirmText}>{t('row.confirmDelete')}</span>
              <button
                type="button"
                className={styles.action + ' ' + styles.danger}
                onClick={onConfirmDelete}
                disabled={busy || suspended}
              >
                {busy ? t('row.deleting') : t('card.delete')}
              </button>
              <button
                type="button"
                className={styles.action}
                onClick={onCancelDelete}
                disabled={busy || suspended}
              >
                {t('row.cancelDelete')}
              </button>
            </span>
          ) : (
            <button
              type="button"
              className={styles.action + ' ' + styles.danger}
              onClick={onStartDelete}
              disabled={busy || suspended}
            >
              {t('card.delete')}
            </button>
          ))}
      </span>
      {(exported || exportFailed) && (
        <span className={exportFailed ? styles.exportFailed : styles.exported} role="status">
          {exportFailed ? t('card.exportFailed') : t('card.exported')}
        </span>
      )}
    </div>
  )
}
