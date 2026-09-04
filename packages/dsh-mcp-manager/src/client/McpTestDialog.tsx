import type { TestOutcome } from './EntryEditor.js'
import { McpEntryModal } from './McpEntryModal.js'
import styles from './mcp-test-dialog.module.css'

export interface McpTestDialogProps {
  /** 被测服务器名（确认测的是哪一台） */
  serverName: string
  /** 测试结果；undefined 表示仍在测试中 */
  result: TestOutcome | undefined
  t: (key: string, params?: Record<string, string>) => string
  onClose(): void
}

/**
 * 测试连接结果弹窗：点击行内「测试」后弹出，先显示「测试中…」，
 * 模型完成后原地更新为成功（工具列表胶囊）或失败（错误信息）。
 * 结果不再渲染进列表行内，避免挤压行高。
 */
export function McpTestDialog({ serverName, result, t, onClose }: McpTestDialogProps): JSX.Element {
  return (
    <McpEntryModal
      title={t('test.title')}
      closeLabel={t('modal.close')}
      busy={false}
      onClose={onClose}
    >
      <p className={styles.testTarget}>{serverName}</p>
      {/* 常驻 live region：pending → 成功/失败 原地切换时屏幕阅读器可持续播报 */}
      <div role="status">
        {result === undefined ? (
          <p className={styles.testPending}>{t('test.pending')}</p>
        ) : result.ok ? (
          <>
            <p className={styles.testSummary}>
              {t('test.okSummary', { n: String(result.tools?.length ?? 0) })}
            </p>
            {result.tools !== undefined && result.tools.length > 0 && (
              <ul className={styles.toolChips}>
                {result.tools.map((tool) => (
                  <li key={tool} className={styles.toolChip}>
                    {tool}
                  </li>
                ))}
              </ul>
            )}
          </>
        ) : (
          <>
            <p className={styles.testSummary + ' ' + styles.testSummaryError}>
              {t('test.failSummary')}
            </p>
            {result.error !== undefined && result.error !== '' && (
              <p className={styles.testError}>{result.error}</p>
            )}
          </>
        )}
      </div>
    </McpEntryModal>
  )
}
