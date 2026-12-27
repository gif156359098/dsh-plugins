export const NS = 'turn-status'

export const zh = {
  'card.unavailable': '插件未加载或未启用，配置不可用',
  'card.enabled': '启用趣味提示语',
  'card.phrases': '自定义提示语（每行一条）',
  'card.phrasesHint': '留空则使用内置默认短语',
  'card.phrasesBuiltinHint': '当前为内置默认短语，修改后保存即成为自定义提示语',
  'card.interval': '定时刷新间隔（秒）',
  'card.intervalHint': '任务进行中每 N 秒换一次提示语；0 = 仅每轮任务开始刷新',
  'card.intervalInvalid': '需为 0–3600 的整数',
  'card.readOnly': '当前只读，无法修改设置',
  'card.saveFailed': '保存失败，请重试',
  'card.overridden': '已覆盖',
  'card.reset': '恢复默认',
  'card.save': '保存',
  'card.saving': '保存中…',
  'card.generate': 'AI 生成',
  'dialog.title': 'AI 生成提示语',
  'dialog.close': '关闭',
  'dialog.loading': '正在检索 DeepSeek 热梗…',
  'dialog.deepLoading': '后台 Agent 正在检索素材并生成提示语，可能需要更长时间…',
  'dialog.deepSearch': '深度搜索',
  'dialog.unsourced': 'AI 创作：本批未提供可核对的网页来源。',
  'dialog.sources': '参考来源 {count} 个',
  'dialog.replaceHint': '将替换现有 {count} 条提示语',
  'dialog.use': '使用',
  'dialog.regenerate': '换一批',
  'dialog.cancel': '取消',
  'dialog.retry': '重试',
  'dialog.error.transport': '无法连接生成服务，请确认宿主已加载插件',
  'dialog.error.web-unavailable': '宿主未启用联网检索',
  'dialog.error.search-failed': '联网检索失败：{message}',
  'dialog.error.deep-search-available':
    '快速搜索没有找到可用素材。你可以重试，或启动后台 Agent 深度搜索；后者可能耗时更长、使用更多模型调用。',
  'dialog.error.agent-failed': '深度搜索失败：{message}',
  'dialog.error.llm-unavailable': '宿主未配置可用模型',
  'dialog.error.generation-failed': 'AI 生成失败：{message}',
  'dialog.error.parse-failed': '生成结果无法解析，请重试',
  'dialog.error.bad-request': '请求参数无效',
  'dialog.error.internal': '生成服务内部错误，请稍后重试',
}

/** Dictionary key union of the `turn-status` namespace (zh is the key source of truth). */
export type TurnStatusLocaleKey = keyof typeof zh

export const en = {
  'card.unavailable': 'The plugin is not loaded or enabled; its settings are unavailable',
  'card.enabled': 'Enable playful status',
  'card.phrases': 'Custom phrases (one per line)',
  'card.phrasesHint': 'Leave empty to use the built-in default phrases',
  'card.phrasesBuiltinHint':
    'Showing the built-in default phrases; edit and save to make them custom',
  'card.interval': 'Refresh interval (seconds)',
  'card.intervalHint': 'Switches the phrase every N seconds mid-turn; 0 = only on each turn start',
  'card.intervalInvalid': 'Must be an integer between 0 and 3600',
  'card.readOnly': 'Read-only; settings cannot be changed',
  'card.saveFailed': 'Failed to save. Please try again',
  'card.overridden': 'Overridden',
  'card.reset': 'Reset to defaults',
  'card.save': 'Save',
  'card.saving': 'Saving…',
  'card.generate': 'Generate with AI',
  'dialog.title': 'Generate phrases with AI',
  'dialog.close': 'Close',
  'dialog.loading': 'Searching DeepSeek memes…',
  'dialog.deepLoading':
    'The background agent is searching for material and generating phrases. This may take longer…',
  'dialog.deepSearch': 'Deep search',
  'dialog.unsourced':
    'AI-generated phrases: no verifiable web sources were provided for this batch.',
  'dialog.sources': '{count} sources',
  'dialog.replaceHint': 'This will replace your current {count} custom phrases',
  'dialog.use': 'Use',
  'dialog.regenerate': 'Regenerate',
  'dialog.cancel': 'Cancel',
  'dialog.retry': 'Retry',
  'dialog.error.transport':
    'Cannot reach the generate service. Make sure the host has loaded this plugin',
  'dialog.error.web-unavailable': 'Web search is not enabled on the host',
  'dialog.error.search-failed': 'Web search failed: {message}',
  'dialog.error.deep-search-available':
    'Quick search found no usable material. Retry, or start a deep search with a background agent. Deep search may take longer and make additional model calls.',
  'dialog.error.agent-failed': 'Deep search failed: {message}',
  'dialog.error.llm-unavailable': 'No usable model is configured on the host',
  'dialog.error.generation-failed': 'AI generation failed: {message}',
  'dialog.error.parse-failed': 'Could not parse the generated result. Please try again',
  'dialog.error.bad-request': 'Invalid request parameters',
  'dialog.error.internal': 'The generate service hit an internal error. Please try again later',
} satisfies Record<TurnStatusLocaleKey, string>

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
