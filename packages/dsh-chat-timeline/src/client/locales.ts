// 类型级 import：拉入 slots 包的 declare module 增强，保证下方 augmentation 合法。
// eslint-disable-next-line @typescript-eslint/no-unused-vars -- 类型级 import（构建时被 esbuild 擦除）
import type { SlotMap } from '@deepseek-ai/dsh-client-ui-slots'

export const NS = 'chat-timeline'

export const zh = {
  'card.title': '对话时间线',
  'card.description': '复刻官网对话导航栏：竖轨指示 + 悬停预览 + 点击跳转，可配置左右位置',
  'card.enabled': '启用对话时间线',
  'card.side': '显示位置',
  'card.sideLeft': '聊天区域左侧',
  'card.sideRight': '聊天区域右侧',
  'card.sideHint': '切换后实时生效',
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
  'rail.aria': '会话时间线',
  'rail.previewTitle': '消息预览',
  'rail.jumpAria': '跳转到第 {n} 条用户消息',
}

/** Dictionary key union of the `chat-timeline` namespace (zh is the key source of truth). */
export type ChatTimelineLocaleKey = keyof typeof zh

export const en = {
  'card.title': 'Chat timeline',
  'card.description':
    'Official-style chat navigation rail: tick indicators, hover preview, click to jump, configurable side',
  'card.enabled': 'Enable chat timeline',
  'card.side': 'Position',
  'card.sideLeft': 'Left of the chat area',
  'card.sideRight': 'Right of the chat area',
  'card.sideHint': 'Takes effect immediately',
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
  'rail.aria': 'Chat timeline',
  'rail.previewTitle': 'Message preview',
  'rail.jumpAria': 'Jump to user message {n}',
} satisfies Record<ChatTimelineLocaleKey, string>

declare module '@deepseek-ai/dsh-client-ui-slots' {
  interface LocaleNamespaceMap {
    /** dsh-chat-timeline card and rail copy. */
    'chat-timeline': ChatTimelineLocaleKey
  }
}
