import type { SlotMap } from '@deepseek-ai/dsh-client-ui-slots'

export const NS = 'turn-fold'

export const zh = {
  'card.description': '长会话防卡死：自动续页 + 空闲回收（官方 API 实现，无 DOM 改写）',
  'card.enabled': '启用',
  'card.enabledHint': '总开关；关闭后本插件不做任何操作，行为完全等同官方',
  'card.autoLoadOlder': '自动续页',
  'card.autoLoadOlderHint': '滚动接近已加载内容顶部时自动加载更早历史（等效点击官方「加载更早」）',
  'card.loadTriggerScreens': '触发距离（屏）',
  'card.loadTriggerScreensHint': '距顶部不足该屏数时开始续页，默认 2',
  'card.recycle': '空闲回收',
  'card.recycleHint':
    '停留在最新内容且空闲后，把已加载窗口收回尾部一页（释放内存；向上滚动会再补齐）',
  'card.recycleDelaySeconds': '空闲多久后回收（秒）',
  'card.recycleDelaySecondsHint': '默认 90；越大越保守',
  'card.dragFreeze': '拖拽手柄时冻结正文重排',
  'card.dragFreezeHint':
    '拖尺寸手柄期间正文不重排（宽度冻结，松手后一次性重排）；缓解流式输出时拖拽卡顿，默认关闭',
  'card.unavailable': '设置暂不可用（宿主未加载或未启用）',
  'card.readOnly': '当前只读，无法修改设置',
  'card.saveFailed': '保存失败，请重试',
  'card.save': '保存',
  'card.saving': '保存中…',
  'card.invalid': '请检查数值字段',
}

export const en = {
  'card.dragFreeze': 'Freeze transcript reflow while dragging',
  'card.dragFreezeHint':
    'Keep the transcript from reflowing while dragging the resize handle (single reflow on release); mitigates stutter during streaming, off by default',
  'card.description':
    'Long-session protection: auto-paging and idle recycling on official APIs (no DOM rewriting)',
  'card.enabled': 'Enabled',
  'card.enabledHint': 'Master switch; when off this plugin does nothing and behaviour is stock',
  'card.autoLoadOlder': 'Auto-load older history',
  'card.autoLoadOlderHint':
    'Load older history when scrolling near the top (same path as the official button)',
  'card.loadTriggerScreens': 'Trigger distance (screens)',
  'card.loadTriggerScreensHint': 'Start paging within this many screens of the top; default 2',
  'card.recycle': 'Idle recycling',
  'card.recycleHint':
    'After idling at the newest content, collapse the loaded window back to the tail page (frees memory; content reloads when scrolling up)',
  'card.recycleDelaySeconds': 'Idle seconds before recycling',
  'card.recycleDelaySecondsHint': 'Default 90; higher is more conservative',
  'card.unavailable': 'Settings unavailable (host plugin not loaded or disabled)',
  'card.readOnly': 'Read-only settings',
  'card.saveFailed': 'Save failed, please retry',
  'card.save': 'Save',
  'card.saving': 'Saving…',
  'card.invalid': 'Check the numeric fields',
}

declare module '@deepseek-ai/dsh-client-ui-slots' {
  interface LocaleNamespaceMap {
    'turn-fold': typeof zh
  }
}

// 类型级引用：确保 SlotMap 的 declare module 增强已进入本包程序
export type { SlotMap }
