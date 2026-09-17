// src/client/locales.ts
export const NS = 'dsh-input-history'

export const zh = {
  'tab.label': '输入历史',
  'badge.history': '历史',
  'badge.hint.restore': '再按 ↓ 恢复草稿',
  'settings.title': '输入历史',
  'settings.description': '键盘 ↑/↓ 切换当前会话历史输入记录的容量上限',
  'settings.maxEntries': '历史容量（条）',
  'settings.hint': '16–1024 的整数；导航可到达的最近条目数上限',
  'settings.invalid': '请输入 16–1024 之间的整数',
  'settings.unsaved': '未保存',
  'settings.readOnly': '只读',
  'settings.reset': '重置',
  'settings.save': '保存',
  'settings.saving': '保存中',
  'settings.discard': '撤销',
  'settings.saveFailed': '保存失败，请重试',
}

export const en = {
  'tab.label': 'Input history',
  'badge.history': 'History',
  'badge.hint.restore': 'Press ↓ to restore your draft',
  'settings.title': 'Input history',
  'settings.description': 'Capacity of ↑/↓ history switching in the current session',
  'settings.maxEntries': 'History entries',
  'settings.hint': 'An integer 16–1024; the newest inputs reachable by navigation',
  'settings.invalid': 'Enter an integer between 16 and 1024',
  'settings.unsaved': 'Unsaved',
  'settings.readOnly': 'Read only',
  'settings.reset': 'Reset',
  'settings.save': 'Save',
  'settings.saving': 'Saving',
  'settings.discard': 'Discard',
  'settings.saveFailed': 'Save failed, please retry',
}

/** 字典键并集（保持与 zh 同步）。 */
export type InputHistoryLocaleKey = keyof typeof zh

declare module '@deepseek-ai/dsh-client-ui-slots' {
  interface LocaleNamespaceMap {
    'dsh-input-history': InputHistoryLocaleKey
  }
}
