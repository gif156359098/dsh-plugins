import { dictionaries } from "./locales"

export function dictionariesWithCard(): Record<string, Record<string, string>> {
  const base = dictionaries()
  base["zh"] = {
    ...base["zh"],
    "card.title": "用量统计",
    "card.description": "Token 与花费统计：高峰/闲时计价、每日/每周/每月趋势",
    "enabled": "启用统计",
    "peakWindows": "高峰窗口",
    "peakWindowsHint": "本地时区小时区间，逗号分隔；默认 9-12,14-18（官方北京时间）",
    "prices": "价格表（¥/百万 tokens）",
    "pricesHint": "每行一模型：模型 高峰命中 高峰未命中 高峰输出 闲时命中 闲时未命中 闲时输出",
    "retention": "保留天数",
    "retentionHint": "0 = 永久保留",
    "refreshSeconds": "自动刷新秒数",
    "refreshHint": "仪表盘打开时自动刷新间隔，0 = 关闭",
    "unsaved": "未保存",
    "overridden": "已覆盖",
    "reset": "恢复默认",
    "save": "保存",
    "saving": "保存中…",
    "discard": "放弃修改",
    "saveFailed": "保存失败，请重试",
  }
  base["en"] = {
    ...base["en"],
    "card.title": "Usage Stats",
    "card.description": "Token and cost statistics: peak/off-peak pricing, daily/weekly/monthly trends",
    "enabled": "Enable stats",
    "peakWindows": "Peak windows",
    "peakWindowsHint": "Local-time hour ranges, comma-separated; default 9-12,14-18 (official Beijing time)",
    "prices": "Price table (¥/1M tokens)",
    "pricesHint": "One model per line: model peakHit peakMiss peakOut offHit offMiss offOut",
    "retention": "Retention days",
    "retentionHint": "0 = keep forever",
    "refreshSeconds": "Auto-refresh seconds",
    "refreshHint": "Dashboard refresh interval while open, 0 = off",
    "unsaved": "Unsaved",
    "overridden": "Overridden",
    "reset": "Reset",
    "save": "Save",
    "saving": "Saving…",
    "discard": "Discard",
    "saveFailed": "Save failed, please retry",
  }
  return base
}
