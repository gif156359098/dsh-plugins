export interface TimelineSettings {
  enabled: boolean
  side: 'left' | 'right'
}

/** 解析插件设置快照（防御式）：任何非法字段回退默认值，不抛错。 */
export function parseTimelineSettings(value: unknown): TimelineSettings {
  const v = (value ?? {}) as { enabled?: unknown; side?: unknown }
  const side = v.side === 'left' ? 'left' : v.side === 'right' ? 'right' : 'right'
  return { enabled: v.enabled !== false, side }
}
