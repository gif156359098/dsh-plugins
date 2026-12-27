import { TAG_COLORS } from './tag-constants.js'

/** 色板按钮的可读名称：不把十六进制颜色当作 aria-label 念给屏幕阅读器。 */
const COLOR_KEYS: Readonly<Record<(typeof TAG_COLORS)[number], string>> = {
  '#4d93f8': 'blue',
  '#3f77d8': 'indigo',
  '#45d9e7': 'cyan',
  '#22c55e': 'green',
  '#f2af63': 'orange',
  '#f25a5a': 'red',
  '#a78bfa': 'purple',
  '#7f8287': 'gray',
}

export function tagColorLabel(color: string, t: (key: string) => string): string {
  const key = COLOR_KEYS[color as (typeof TAG_COLORS)[number]]
  return key === undefined ? t('tag.color.custom') : t(`tag.color.${key}`)
}
