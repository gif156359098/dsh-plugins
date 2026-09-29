import {
  Button,
  IconDownloadOutlineRegular,
  IconTrashOutlineRegular,
  StateDot,
  Switch,
  Tag,
} from '@deepseek-ai/dsh-client-ui-primitives'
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

const STATUS_KEY: Record<ServerStatus, string> = {
  online: 'card.online',
  offline: 'card.offline',
  invalid: 'card.invalid',
  unknown: 'card.unknown',
}

/**
 * 端点摘要用：URL 里内嵌的凭据（`https://user:pass@host/…`）不往列表上印。
 * 只剥 userinfo 一段——查询串里可能带 tool 白名单等有用信息，且同一个值在「编辑」弹窗里
 * 本来就是明文可改的，这里额外遮它会前后不一致。
 */
function stripCredentials(url: string): string {
  return url.replace(/^([a-z][a-z0-9+.-]*:\/\/)[^/@]*@/i, '$1')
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

/**
 * 一行服务器：状态点 + 名称 + 徽标 + 动作区（编辑 / 测试连接 / 导出 / 删除 + 开关）。
 *
 * 导出与删除是**图标按钮**（各带 aria-label 与原生 title）：四个文字按钮并排会把名称
 * 挤到很窄，而这两个是低频/破坏性动作，收成图标后常规动作（编辑、测试连接）更醒目。
 * 删除的两段式确认条渲染在下一行，确认时行内控件不会位移。
 */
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
  // 端点摘要：stdio 给命令行、http 给 URL（列表里唯一能看出「这台到底跑什么」的地方）
  const endpoint =
    entry.transport === 'stdio'
      ? [entry.command ?? '', ...entry.args].filter((part) => part !== '').join(' ')
      : stripCredentials(entry.url ?? '')
  return (
    <div className={styles.item} data-mcp-row={entry.id}>
      <div className={styles.row}>
        {/* 状态点纯装饰（title 给鼠标提示）；sr-only 文本承载状态语义（SR 播报） */}
        <StateDot
          state={DOT_STATE[status]}
          className={status === 'unknown' ? styles.dotUnknown : undefined}
        />
        <span className={styles.srOnly}>{t(STATUS_KEY[status])}</span>
        {/* 身份列（官方 rowMain）：名称 + 端点摘要两行，独占行内余量 */}
        <div className={styles.rowMain}>
          <span className={styles.serverName} data-mcp-name title={entry.serverName}>
            {entry.serverName}
          </span>
          {endpoint !== '' && (
            <span className={styles.rowDetail} title={endpoint}>
              {endpoint}
            </span>
          )}
        </div>
        <Tag tone="neutral">{entry.transport}</Tag>
        {entry.disabled && <Tag tone="outline">{t('card.disabled')}</Tag>}
        {/* 启用开关是**状态**不是动作：单独占位，与动作区分开一格 */}
        {editable && (
          <span className={styles.statusToggle}>
            <Switch
              checked={!entry.disabled}
              label={entry.disabled ? t('row.enable') : t('row.disable')}
              title={entry.disabled ? t('row.enable') : t('row.disable')}
              disabled={locked}
              onChange={() => onToggle()}
            />
          </span>
        )}
        <span className={styles.actions}>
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
            <Button
              size="sm"
              variant="ghost"
              className={styles.iconButton}
              aria-label={t('row.exportTitle')}
              title={t('row.exportTitle')}
              icon={<IconDownloadOutlineRegular size={14} />}
              disabled={locked}
              onClick={onExport}
            />
          )}
          {editable && (
            <Button
              size="sm"
              variant="ghost"
              className={styles.iconButton + ' ' + styles.danger}
              aria-label={t('card.delete')}
              title={t('card.delete')}
              /* 触发按钮在确认期间保持挂载（只是禁用）：动作区宽度不变，
                 行内其他控件不会被挤得左右挪动，同时它自己就是「正在确认」的指示 */
              aria-expanded={confirming}
              icon={<IconTrashOutlineRegular size={14} />}
              disabled={locked || confirming}
              onClick={onStartDelete}
            />
          )}
        </span>
      </div>
      {editable && confirming && (
        <div className={styles.confirmBar} role="group" aria-label={t('card.delete')}>
          <span className={styles.confirmText}>
            <span className={styles.confirmTitle}>
              {t('row.confirmDelete', { name: entry.serverName })}
            </span>
            <span className={styles.confirmHint}>{t('row.deleteHint')}</span>
          </span>
          <span className={styles.confirmActions}>
            {/* 顺序照官方对话框页脚（RiskConfirmation）：安全动作在前、确认动作在后并靠右 */}
            <Button size="sm" variant="outline" onClick={onCancelDelete} disabled={locked}>
              {t('row.cancelDelete')}
            </Button>
            <Button
              size="sm"
              variant="ghost"
              className={styles.danger}
              onClick={onConfirmDelete}
              disabled={locked}
            >
              {busy ? t('row.deleting') : t('card.delete')}
            </Button>
          </span>
        </div>
      )}
      {(exported || exportFailed) && (
        <div className={styles.notice} role="status">
          <span className={exportFailed ? styles.exportFailed : styles.exported}>
            {exportFailed ? t('card.exportFailed') : t('card.exported')}
          </span>
        </div>
      )}
    </div>
  )
}
