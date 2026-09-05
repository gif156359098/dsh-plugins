export const NS = 'session-tools'

export const zh = {
  'menu.aiRename': 'AI 重命名',
  'menu.clearWorkspace': '清空会话',
  'clear.dialog.title': '清空工作区「{name}」的会话',
  'clear.dialog.description':
    '将归档该工作区下 {n} 个可归档的会话（运行中、空白、子代理与已归档会话会自动跳过）。归档后会话将从列表隐藏；官方暂无恢复入口，会话数据不会删除。',
  'clear.dialog.confirm': '清空',
  'clear.dialog.cancel': '取消',
  'clear.done': '已归档 {n} 个会话',
  'clear.none': '没有可归档的会话',
  'rename.generating': '正在生成标题…',
  'rename.done': '标题已更新',
  'error.unknown': '操作失败，请重试',
}

/** Dictionary key union of the `session-tools` namespace (zh is the key source of truth). */
export type SessionToolsLocaleKey = keyof typeof zh

export const en = {
  'menu.aiRename': 'AI rename',
  'menu.clearWorkspace': 'Clear sessions',
  'clear.dialog.title': 'Clear sessions in workspace "{name}"',
  'clear.dialog.description':
    'This archives {n} archivable sessions in the workspace (running, blank, subagent, and archived ones are skipped). Archived sessions are hidden from the list; DSH currently offers no restore entry, and session data is kept.',
  'clear.dialog.confirm': 'Clear',
  'clear.dialog.cancel': 'Cancel',
  'clear.done': 'Archived {n} sessions',
  'clear.none': 'No sessions to archive',
  'rename.generating': 'Generating title…',
  'rename.done': 'Title updated',
  'error.unknown': 'Operation failed. Please try again',
} satisfies Record<SessionToolsLocaleKey, string>

/**
 * Register the namespace so the typed locale/slot overloads apply (same
 * pattern as dsh-turn-status / dsh-at-file locales.ts).
 */
declare module '@deepseek-ai/dsh-client-ui-slots' {
  interface LocaleNamespaceMap {
    /** dsh-session-tools menu / dialog / toast copy. */
    'session-tools': SessionToolsLocaleKey
  }
}
