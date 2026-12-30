import type { PresetInfo } from '../shared.js'

// 内置预设的官方本地化键（命名空间 settings.agentPreset）。
const BUILTIN_KEYS: Record<string, string> = {
  standard: 'presetStandardName',
  chat: 'presetChatName',
  ptc: 'presetPtcName',
  minimal: 'presetMinimalName',
  cordis: 'presetCordisName',
}

// 官方命名空间不可用时的兜底名称（不依赖官方字典是否已注册）。
const FALLBACK: Record<string, Record<'zh' | 'en', string>> = {
  standard: { zh: '标准模式', en: 'Standard mode' },
  chat: { zh: '聊天模式', en: 'Chat mode' },
  ptc: { zh: 'PTC 模式', en: 'PTC mode' },
  minimal: { zh: '极简模式', en: 'Minimal mode' },
  cordis: { zh: '创造模式', en: 'Cordis mode' },
}

/**
 * 解析预设的展示名：自定义预设用自身 name，内置预设走官方本地化键，再回退内置字典。
 * @param preset - 预设信息
 * @param officialT - 官方 settings.agentPreset 命名空间的翻译函数（不可用时为 null）
 * @param locale - 当前界面语言
 * @returns 展示名
 */
export function presetDisplayName(
  preset: PresetInfo,
  officialT: ((key: string) => string) | null,
  locale: 'zh' | 'en',
): string {
  if (typeof preset.name === 'string' && preset.name.trim() !== '') return preset.name
  const key = BUILTIN_KEYS[preset.id]
  if (key !== undefined) {
    if (officialT !== null) {
      try {
        const value = officialT(key)
        if (typeof value === 'string' && value !== '' && value !== key) return value
      } catch {
        // 官方字典未注册该键：回退内置字典
      }
    }
    return FALLBACK[preset.id]?.[locale] ?? preset.id
  }
  return preset.id
}
