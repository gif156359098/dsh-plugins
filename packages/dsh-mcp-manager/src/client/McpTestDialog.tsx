import type { TestOutcome } from './EntryEditor.js'
import { McpEntryModal } from './McpEntryModal.js'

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
      <p className="dmm-testTarget">{serverName}</p>
      {result === undefined ? (
        <p className="dmm-testPending" role="status">
          {t('test.pending')}
        </p>
      ) : result.ok ? (
        <>
          <p className="dmm-testSummary">
            {t('test.okSummary', { n: String(result.tools?.length ?? 0) })}
          </p>
          {result.tools !== undefined && result.tools.length > 0 && (
            <ul className="dmm-toolChips">
              {result.tools.map((tool) => (
                <li key={tool} className="dmm-toolChip">
                  {tool}
                </li>
              ))}
            </ul>
          )}
        </>
      ) : (
        <>
          <p className="dmm-testSummary dmm-testSummaryError">{t('test.failSummary')}</p>
          {result.error !== undefined && result.error !== '' && (
            <p className="dmm-testError">{result.error}</p>
          )}
        </>
      )}
    </McpEntryModal>
  )
}
