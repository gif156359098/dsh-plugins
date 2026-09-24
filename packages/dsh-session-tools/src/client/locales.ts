export const NS = 'session-tools'

export const zh = {
  'menu.aiRename': 'AI 重命名',
  'rename.generating': '正在生成标题…',
  'rename.done': '标题已更新',
  'error.unknown': '操作失败，请重试',
}

/** Dictionary key union of the `session-tools` namespace (zh is the key source of truth). */
export type SessionToolsLocaleKey = keyof typeof zh

export const en = {
  'menu.aiRename': 'AI rename',
  'rename.generating': 'Generating title…',
  'rename.done': 'Title updated',
  'error.unknown': 'Operation failed. Please try again',
} satisfies Record<SessionToolsLocaleKey, string>

/**
 * Register the namespace so the typed locale/slot overloads apply (same
 * pattern as dsh-turn-status / dsh-mcp-manager locales.ts).
 */
declare module '@deepseek-ai/dsh-client-ui-slots' {
  interface LocaleNamespaceMap {
    /** dsh-session-tools menu copy and toast copy. */
    'session-tools': SessionToolsLocaleKey
  }
}
