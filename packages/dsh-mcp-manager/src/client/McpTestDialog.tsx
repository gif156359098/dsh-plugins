import { Button } from '@deepseek-ai/dsh-client-ui-primitives'
import { McpDialog } from './McpDialog.js'
import { TestResultView } from './TestResultView.js'
import type { TestOutcome } from './EntryEditor.js'

export interface McpTestDialogProps {
  /** 被测服务器名（标题下说明测的是哪一台） */
  serverName: string
  /** 测试结果；undefined 表示仍在测试中 */
  result: TestOutcome | undefined
  t: (key: string, params?: Record<string, string>) => string
  /** 重新发起一次测试（原地重测，不必先关窗再点行内按钮） */
  onRetest(): void
  onClose(): void
}

/**
 * 连接测试结果弹窗：行内点「测试连接」后弹出，先显示进行中，完成后原地更新为
 * 成功（工具清单）或失败（可复制的错误块）。
 *
 * 内容排版全部交给 {@link TestResultView}（与编辑器页脚的测试结果同源，两处不会各写
 * 一套状态语言），本组件只负责标题、目标说明与动作条。没有自己的样式文件。
 */
export function McpTestDialog({
  serverName,
  result,
  t,
  onRetest,
  onClose,
}: McpTestDialogProps): JSX.Element {
  const pending = result === undefined
  return (
    <McpDialog
      title={t('test.title')}
      description={t('test.target', { name: serverName })}
      closeLabel={t('modal.close')}
      size="result"
      footer={
        <>
          <Button variant="outline" onClick={onRetest} disabled={pending}>
            {t('test.retest')}
          </Button>
          <Button variant="primary" onClick={onClose}>
            {t('modal.close')}
          </Button>
        </>
      }
      onClose={onClose}
    >
      <TestResultView result={result} t={t} variant="bare" />
    </McpDialog>
  )
}
