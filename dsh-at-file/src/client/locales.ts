export const NS = 'dsh-at-file'

export const zh = {
  'card.title': '@ 文件引用',
  'card.description': '配置 @ 文件快捷引用的开关与搜索排除清单',
  'card.enabled': '启用 @ 文件快捷引用',
  'card.includeDirs': '包含目录候选（@ 菜单显示 📁，发送为 src/）',
  'card.exclude': '排除规则（每行一个，支持 * 和 ?）',
  'card.excludeHint': '目录名命中任一段即整棵剪枝（如 node_modules）',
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
  'card.title': '@ file reference',
  'card.description': 'Toggles @ file references and edits the search exclude list',
  'card.enabled': 'Enable @ file references',
  'card.includeDirs': 'Include directory candidates (📁 in @ menu, sent as src/)',
  'card.exclude': 'Exclude patterns (one per line, * and ? supported)',
  'card.excludeHint': 'A directory whose name matches any segment is pruned entirely',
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

/** Dictionary key union of the `dsh-at-file` namespace (kept in sync with zh). */
export type AtFileLocaleKey = keyof typeof zh

declare module '@deepseek-ai/dsh-client-ui-slots' {
  interface LocaleNamespaceMap {
    /** dsh-at-file card copy. */
    'dsh-at-file': AtFileLocaleKey
  }
}
