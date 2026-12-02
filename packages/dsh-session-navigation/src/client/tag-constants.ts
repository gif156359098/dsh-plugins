/**
 * 自定义标签的共享契约：host 校验与浏览器色板必须使用同一组上限和颜色。
 * 颜色取自官方品牌色板与内置标签色，保证亮/暗主题下都能作为圆点与描边使用。
 */
export const MAX_CUSTOM_TAGS = 24
export const TAG_LABEL_MAX = 12
export const TAG_SHORT_MAX = 4
export const DEFAULT_TAG_COLOR = '#7f8287'

export const TAG_COLORS = [
  '#4d93f8',
  '#3f77d8',
  '#45d9e7',
  '#22c55e',
  '#f2af63',
  '#f25a5a',
  '#a78bfa',
  '#7f8287',
] as const

export const TAG_COLOR_RE = /^#[0-9a-fA-F]{6}$/

export function isTagColor(value: string): boolean {
  return TAG_COLOR_RE.test(value)
}
