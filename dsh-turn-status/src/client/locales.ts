export const NS = 'turn-status'

export const zh = {
  'card.title': '状态提示语',
  'card.description': '把 AI 工作状态提示语换成随机趣味短语',
  'card.enabled': '启用趣味提示语',
  'card.phrases': '自定义提示语（每行一条）',
  'card.phrasesHint': '留空则使用内置默认短语',
  'card.interval': '定时刷新间隔（秒）',
  'card.intervalHint': '任务进行中每 N 秒换一次提示语；0 = 仅每轮任务开始刷新',
  'card.intervalInvalid': '需为 0–3600 的整数',
  'card.unsaved': '未保存',
  'card.readOnly': '当前只读，无法修改设置',
  'card.saveFailed': '保存失败，请重试',
  'card.collapse': '收起',
  'card.expand': '展开',
  'card.overridden': '已覆盖',
  'card.reset': '恢复默认',
  'card.save': '保存',
  'card.saving': '保存中…',
  'card.discard': '放弃修改',
}

export const en = {
  'card.title': 'Turn status',
  'card.description': 'Replaces the AI working status text with playful random phrases',
  'card.enabled': 'Enable playful status',
  'card.phrases': 'Custom phrases (one per line)',
  'card.phrasesHint': 'Leave empty to use the built-in default phrases',
  'card.interval': 'Refresh interval (seconds)',
  'card.intervalHint': 'Switches the phrase every N seconds mid-turn; 0 = only on each turn start',
  'card.intervalInvalid': 'Must be an integer between 0 and 3600',
  'card.unsaved': 'Unsaved',
  'card.readOnly': 'Read-only; settings cannot be changed',
  'card.saveFailed': 'Failed to save. Please try again',
  'card.collapse': 'Collapse',
  'card.expand': 'Expand',
  'card.overridden': 'Overridden',
  'card.reset': 'Reset to defaults',
  'card.save': 'Save',
  'card.saving': 'Saving…',
  'card.discard': 'Discard',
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
