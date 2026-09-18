import { Button, StateDot, Switch, Tag } from '@deepseek-ai/dsh-client-ui-primitives'
import type { StateDotState } from '@deepseek-ai/dsh-client-ui-primitives'
import type { McpServerEntry } from '../model.js'
import type { ServerStatus } from '../status-tracker.js'
import styles from './mcp-row.module.css'

/**
 * 状态 → 官方 StateDot 语义（green done / amber warning / red error / grey idle）。
 * unknown（尚未探活）与 offline 同为 idle 灰，靠 dashed 类区分外观、
 * 靠 sr-only 文本与 title 区分语义。
 */
const DOT_STATE: Record<ServerStatus, StateDotState> = {
  online: 'done',
  offline: 'idle',
  invalid: 'error',
  unknown: 'idle',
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
  const locked = busy || suspended
  return (
    <div className={styles.row}>
      {/* 状态点纯装饰（title 给鼠标提示）；sr-only 文本承载状态语义（SR 播报） */}
      <StateDot
        state={DOT_STATE[status]}
        className={status === 'unknown' ? styles.dotUnknown : undefined}
      />
      <span className={styles.srOnly}>{t(STATUS_KEY[status])}</span>
      <span className={styles.serverName} title={entry.serverName}>
        {entry.serverName}
      </span>
      <Tag tone="neutral">{entry.transport}</Tag>
      {entry.disabled && <Tag tone="outline">{t('card.disabled')}</Tag>}
      <span className={styles.actions}>
        {editable && (
          <Switch
            checked={!entry.disabled}
            label={entry.disabled ? t('row.enable') : t('row.disable')}
            title={entry.disabled ? t('row.enable') : t('row.disable')}
            disabled={locked}
            onChange={() => onToggle()}
          />
        )}
        {editable && (
          <Button size="sm" variant="ghost" onClick={onEdit} disabled={locked}>
            {t('card.edit')}
          </Button>
        )}
        {/* 只读（fileError）时仍保留测试按钮：测试连接是排查配置错误的唯一途径。
            `dmm-test` 是回归测试的稳定钩子（官方组件不保证类名，但我们自己的标记类可以）。 */}
        <Button size="sm" variant="ghost" className="dmm-test" disabled={locked} onClick={onTest}>
          {t('card.test')}
        </Button>
        {editable && (
          <Button size="sm" variant="ghost" onClick={onExport} disabled={locked}>
            {t('card.export')}
          </Button>
        )}
        {editable &&
          (confirming ? (
            <span className={styles.confirmBar}>
              <span className={styles.confirmText}>{t('row.confirmDelete')}</span>
              <Button
                size="sm"
                variant="ghost"
                className={styles.danger}
                onClick={onConfirmDelete}
                disabled={locked}
              >
                {busy ? t('row.deleting') : t('card.delete')}
              </Button>
              <Button size="sm" variant="ghost" onClick={onCancelDelete} disabled={locked}>
                {t('row.cancelDelete')}
              </Button>
            </span>
          ) : (
            <Button
              size="sm"
              variant="ghost"
              className={styles.danger}
              onClick={onStartDelete}
              disabled={locked}
            >
              {t('card.delete')}
            </Button>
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
