// src/client/locales.ts
export const NS = 'dsh-input-history'

export const zh = {
  'badge.history': '历史',
  'badge.hint.restore': '再按 ↓ 恢复草稿',
  'settings.unavailable': '插件未加载或未启用，配置不可用',
  'settings.maxEntries': '历史容量（条）',
  'settings.hint': '16–1024 的整数；导航可到达的最近条目数上限',
  'settings.invalid': '请输入 16–1024 之间的整数',
  'settings.readOnly': '只读',
  'settings.overridden': '已覆盖',
  'settings.reset': '恢复默认',
  'settings.save': '保存',
  'settings.saving': '保存中',
  'settings.saveFailed': '保存失败，请重试',
}

export const en = {
  'badge.history': 'History',
  'badge.hint.restore': 'Press ↓ to restore your draft',
  'settings.unavailable': 'The plugin is not loaded or enabled; its settings are unavailable',
  'settings.maxEntries': 'History entries',
  'settings.hint': 'An integer 16–1024; the newest inputs reachable by navigation',
  'settings.invalid': 'Enter an integer between 16 and 1024',
  'settings.readOnly': 'Read only',
  'settings.overridden': 'Overridden',
  'settings.reset': 'Reset to default',
  'settings.save': 'Save',
  'settings.saving': 'Saving',
  'settings.saveFailed': 'Save failed, please retry',
}

/** 字典键并集（保持与 zh 同步）。 */
export type InputHistoryLocaleKey = keyof typeof zh

declare module '@deepseek-ai/dsh-client-ui-slots' {
  interface LocaleNamespaceMap {
    'dsh-input-history': InputHistoryLocaleKey
  }
}
