export const NS = 'dsh-at-file'

export const zh = {
  'card.title': '@ 文件引用',
  'card.description': '配置 @ 文件快捷引用的开关与搜索排除清单',
  'card.enabled': '启用 @ 文件快捷引用',
  'card.includeDirs': '包含目录候选（@ 菜单显示文件夹图标，选择后继续补全下一级）',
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
  'card.fastReject': '快速过滤（非文件文本）',
  'card.fastRejectHint': '无匹配的 @ 文本（如 npm 包名）在菜单打开前被快速过滤，避免候选框闪烁',
  'card.fastRejectCjk': '过滤自然语言长句（含中文且达长度阈值）',
  'card.fastRejectMinLength': '长度阈值（字符数）',
  'card.fastRejectDotExempt': '含 . 的输入豁免（如 年度报告.docx）',
  'card.fastRejectSlashExempt': '含 / 或 \\ 的输入豁免',
  'card.fastRejectInvalidChar': '过滤含非法路径字符的输入',
  'card.fastRejectIndex': '索引无匹配时直接关闭（索引就绪后生效）',
  'card.fastRejectSegment':
    '路径首段非工作区目录时直接关闭（拦截 @scope/pkg、@user/repo 类包名/仓库名）',
  'card.fastRejectEmptyQuery': '仅当 @ 后输入字符时才展示候选（关闭「敲 @ 即弹出全部文件」）',
}

export const en = {
  'card.title': '@ file reference',
  'card.description': 'Toggles @ file references and edits the search exclude list',
  'card.enabled': 'Enable @ file references',
  'card.includeDirs':
    'Include directory candidates (folder icon in @ menu; picking one continues to the next level)',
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
  'card.fastReject': 'Fast reject (non-file text)',
  'card.fastRejectHint':
    'Non-matching @ text (e.g. npm package names) is filtered before the menu opens, preventing flicker',
  'card.fastRejectCjk': 'Filter CJK prose (contains Han and meets min length)',
  'card.fastRejectMinLength': 'Min length (chars)',
  'card.fastRejectDotExempt': 'Exempt inputs containing "." (e.g. 年度报告.docx)',
  'card.fastRejectSlashExempt': 'Exempt inputs containing "/" or "\\"',
  'card.fastRejectInvalidChar': 'Filter inputs containing invalid path chars',
  'card.fastRejectIndex': 'Close directly when the index has no match (once ready)',
  'card.fastRejectSegment':
    'Close when the first path segment is not a workspace directory (blocks @scope/pkg, @user/repo)',
  'card.fastRejectEmptyQuery':
    'Show candidates only after typing past "@" (disables showing all files on "@")',
}

/** Dictionary key union of the `dsh-at-file` namespace (kept in sync with zh). */
export type AtFileLocaleKey = keyof typeof zh

declare module '@deepseek-ai/dsh-client-ui-slots' {
  interface LocaleNamespaceMap {
    /** dsh-at-file card copy. */
    'dsh-at-file': AtFileLocaleKey
  }
}
