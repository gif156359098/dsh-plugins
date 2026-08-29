// src/client/locales.ts
export const NS = 'dsh-input-history'

export const zh = {
  'badge.history': '历史',
  'badge.hint.restore': '再按 ↓ 恢复草稿',
}

export const en = {
  'badge.history': 'History',
  'badge.hint.restore': 'Press ↓ to restore your draft',
}

/** 字典键并集（保持与 zh 同步）。 */
export type InputHistoryLocaleKey = keyof typeof zh

declare module '@deepseek-ai/dsh-client-ui-slots' {
  interface LocaleNamespaceMap {
    'dsh-input-history': InputHistoryLocaleKey
  }
}
