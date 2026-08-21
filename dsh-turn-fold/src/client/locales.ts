// Force the slots package's type declarations into the TS program so the
// `declare module` augmentation below is legal (without it TS2664 is raised:
// nothing else imports this package yet). Type-only imports are erased by
// esbuild, so there is no runtime dependency.
// eslint-disable-next-line @typescript-eslint/no-unused-vars -- 类型级 import：仅用于拉入该包的 declare module 增强（见上行注释），删除会触发 TS2664
import type { SlotMap } from '@deepseek-ai/dsh-client-ui-slots'

export const NS = 'turn-fold'

export const zh = {
  'card.title': '回合折叠',
  'card.description': '回合完成后自动折叠工具调用与思考过程',
  'card.enabled': '启用回合折叠',
  'card.autoFold': '自动折叠',
  'card.autoFoldHint': '关闭后，新回合完成时不再自动折叠（已折叠的保持现状）',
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
  'fold.tools': '{n} 次工具调用',
  'fold.searches': '{n} 次搜索',
  'fold.sep': ' · ',
  'fold.expandAria': '展开第 {turn} 回合的工作过程',
  'fold.collapseAria': '收起第 {turn} 回合的工作过程',
}

/** Dictionary key union of the `turn-fold` namespace (zh is the key source of truth). */
export type TurnFoldLocaleKey = keyof typeof zh

export const en = {
  'card.title': 'Turn folding',
  'card.description': 'Auto-folds tool calls and thinking after a turn completes',
  'card.enabled': 'Enable turn folding',
  'card.autoFold': 'Auto-fold',
  'card.autoFoldHint':
    'When off, newly completed turns are not folded automatically (folded turns keep their state)',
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
  'fold.tools': '{n} tool calls',
  'fold.searches': '{n} searches',
  'fold.sep': ' · ',
  'fold.expandAria': 'Expand turn {turn} work',
  'fold.collapseAria': 'Collapse turn {turn} work',
} satisfies Record<TurnFoldLocaleKey, string>

declare module '@deepseek-ai/dsh-client-ui-slots' {
  interface LocaleNamespaceMap {
    /** dsh-turn-fold card and fold-bar copy. */
    'turn-fold': TurnFoldLocaleKey
  }
}
