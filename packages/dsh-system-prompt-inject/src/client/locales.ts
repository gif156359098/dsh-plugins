/** 配置页文案命名空间（与 client index.ts 的 locale.register 一致）。 */
export const NS = 'dsh-system-prompt-inject'

/** 简体中文文案。 */
export const zh = {
  'card.unavailable': '插件未加载或未启用，配置不可用',
  'card.readOnly': '当前只读，无法修改设置',
  'card.saveFailed': '保存失败，请重试',
  'card.save': '保存',
  'card.saving': '保存中…',
  'card.enabled': '启用系统提示词注入',
  'card.enabledHint': '关闭后，任何会话都不会注入下面填写的内容。',
  'card.text': '系统提示词内容',
  'card.textHint': '这段文字会作为系统提示词的一部分发送给模型；留空时不注入。',
  'card.position': '注入位置',
  'card.positionAppend': '追加在官方提示词之后',
  'card.positionPrepend': '放在官方提示词之前',
  'card.positionHint': '推荐追加在官方提示词之后，可保留官方提示词的前缀缓存。',
  'card.scope': '生效范围',
  'card.scopeAll': '全部 Agent 预设',
  'card.scopeOnly': '仅指定预设',
  'card.scopeExcept': '排除指定预设',
  'card.scopeHint': '选择哪些 Agent 预设会使用上面填写的系统提示词。',
  'card.scopeLoading': '正在读取预设列表…',
  'card.scopeUnavailable': '暂时无法读取预设列表；已保存的生效范围仍会继续生效。',
  'card.scopeEmpty': '暂无可用预设。',
  'card.scopeNoneSelected': '尚未选择预设，当前不会注入。',
  'card.presetDefault': '默认',
  'card.presetActive': '生效',
  'card.presetInactive': '不生效',
  'card.presetFixedHint': '此预设使用固定的官方系统提示词，自定义内容不会生效。',
  'card.presetBroken': '预设配置异常',
  'card.presetSelect': '在此预设中生效',
  'card.models': '模型过滤',
  'card.modelsHint': '每行一个模型名前缀；留空表示对所有模型生效。带「/」时按「服务商/模型」匹配。',
  'card.modelsPlaceholder': '例如 deepseek-chat',
} as const

/** 英文文案。 */
export const en: Record<keyof typeof zh, string> = {
  'card.unavailable': 'Plugin is not loaded or not enabled; settings are unavailable',
  'card.readOnly': 'Settings are read-only',
  'card.saveFailed': 'Save failed, please try again',
  'card.save': 'Save',
  'card.saving': 'Saving…',
  'card.enabled': 'Enable system prompt injection',
  'card.enabledHint': 'When off, nothing below is injected into any conversation.',
  'card.text': 'System prompt text',
  'card.textHint':
    'This text is sent to the model as part of the system prompt; leave empty to inject nothing.',
  'card.position': 'Placement',
  'card.positionAppend': 'After the official prompt',
  'card.positionPrepend': 'Before the official prompt',
  'card.positionHint':
    'Appending after the official prompt is recommended to keep its prefix cache.',
  'card.scope': 'Applies to',
  'card.scopeAll': 'All agent presets',
  'card.scopeOnly': 'Only selected presets',
  'card.scopeExcept': 'Except selected presets',
  'card.scopeHint': 'Choose which agent presets receive the system prompt above.',
  'card.scopeLoading': 'Loading presets…',
  'card.scopeUnavailable': 'Could not load the preset list; the saved scope still applies.',
  'card.scopeEmpty': 'No presets available.',
  'card.scopeNoneSelected': 'No preset selected yet, so nothing is injected.',
  'card.presetDefault': 'Default',
  'card.presetActive': 'Active',
  'card.presetInactive': 'Inactive',
  'card.presetFixedHint':
    'This preset uses a fixed official system prompt, so custom text has no effect.',
  'card.presetBroken': 'Preset configuration error',
  'card.presetSelect': 'Apply in this preset',
  'card.models': 'Model filter',
  'card.modelsHint':
    'One model name prefix per line; leave empty to apply to every model. Use provider/model to match the provider too.',
  'card.modelsPlaceholder': 'e.g. deepseek-chat',
}
/** 本包文案键集合。 */
export type SystemPromptLocaleKey = keyof typeof zh

/**
 * 注册本包文案命名空间，让类型化的 locale / slot 重载生效。
 */
declare module '@deepseek-ai/dsh-client-ui-slots' {
  interface LocaleNamespaceMap {
    /** dsh-system-prompt-inject card copy. */
    'dsh-system-prompt-inject': SystemPromptLocaleKey
  }
}
