import type { McpServerEntry } from '../model.js'
import { McpEntryModal } from './McpEntryModal.js'
import { EntryEditor } from './EntryEditor.js'

export interface McpViewDialogProps {
  entry: McpServerEntry
  t: (key: string, params?: Record<string, string>) => string
  locale: 'zh' | 'en'
  onClose(): void
}

/**
 * 服务器详情弹窗（外部条目只读查看）：复用「新增/编辑服务器」表单的只读模式
 * —— 同样的字段布局（transport 联动、env/headers、高级设置），全部禁用，
 * 底部仅「关闭」。替代原始 JSON，便于用户阅读。
 */
export function McpViewDialog({ entry, t, locale, onClose }: McpViewDialogProps): JSX.Element {
  return (
    <McpEntryModal
      title={t('view.title')}
      closeLabel={t('modal.close')}
      busy={false}
      onClose={onClose}
    >
      <p className="dmm-readOnly">{t('view.readOnlyHint')}</p>
      <EntryEditor
        entry={entry}
        existingIds={[]}
        existingServerNames={[]}
        t={t}
        busy={false}
        locale={locale}
        readOnly
        onSave={() => {}}
        onCancel={onClose}
      />
    </McpEntryModal>
  )
}
