export const NS = 'turn-status'

export const zh = {
  'card.title': '状态提示语',
  'card.enabled': '启用趣味提示语',
  'card.phrases': '自定义提示语（每行一条，留空使用内置列表）',
  'card.save': '保存',
  'card.reset': '恢复默认',
  'card.discard': '放弃修改',
  'card.overridden': '已覆盖',
  'card.saved': '已保存',
  'card.saving': '保存中…',
  'card.error': '保存失败',
}

export const en = {
  'card.title': 'Turn status',
  'card.enabled': 'Enable playful status',
  'card.phrases': 'Custom phrases (one per line; empty uses built-ins)',
  'card.save': 'Save',
  'card.reset': 'Reset to defaults',
  'card.discard': 'Discard',
  'card.overridden': 'Overridden',
  'card.saved': 'Saved',
  'card.saving': 'Saving…',
  'card.error': 'Save failed',
}

/** Dictionary key union of the `turn-status` namespace (kept in sync with zh). */
export type TurnStatusLocaleKey = keyof typeof zh

/**
 * Register the namespace so the typed locale/slot overloads apply (same
 * pattern as dsh-at-file's locales.ts).
 */
declare module '@deepseek-ai/dsh-client-ui-slots' {
  interface LocaleNamespaceMap {
    /** dsh-turn-status card copy. */
    'turn-status': TurnStatusLocaleKey
  }
}
