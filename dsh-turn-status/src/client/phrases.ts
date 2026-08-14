/** Built-in Chinese playful status phrases (default when the user list is empty). */
export const DEFAULT_PHRASES_ZH: readonly string[] = [
  '深度睡眠中', '摸鱼中', '划水中', '正在疯狂敲键盘', '与 bug 搏斗中',
  '偷学隔壁模型', '思考人生与代码', '烧 CPU 中', '摸鱼被抓包',
  '假装很忙', '给代码喂咖啡', '正在召唤神龙',
]

/** Built-in English fallback phrases for non-zh locales. */
export const DEFAULT_PHRASES_EN: readonly string[] = [
  'Deep sleeping…', 'Slacking off…', 'Rowing the boat…', 'Wrestling a bug…',
  'Spinning the CPU…', 'Pondering life & code…', 'Feeding the code coffee…', 'Summoning the dragon…',
]

/**
 * Resolve the effective phrase list: a non-empty configured list wins;
 * otherwise fall back to the built-in list for the active locale.
 */
export function resolvePhrases(configured: readonly string[], activeLocale: string): readonly string[] {
  const trimmed = configured.map((s) => s.trim()).filter((s) => s !== '')
  if (trimmed.length > 0) return trimmed
  return activeLocale.toLowerCase().startsWith('zh') ? DEFAULT_PHRASES_ZH : DEFAULT_PHRASES_EN
}

/**
 * Pick one phrase randomly without repeating the previous pick.
 * @param list - phrase list (empty returns a no-op pick).
 * @param lastIndex - index of the previous pick (-1 before any pick).
 * @returns the picked phrase and its index.
 */
export function pickPhrase(list: readonly string[], lastIndex: number): { phrase: string; index: number } {
  if (list.length === 0) return { phrase: '', index: -1 }
  if (list.length === 1) return { phrase: list[0], index: 0 }
  let index = Math.floor(Math.random() * list.length)
  if (index === lastIndex) index = (index + 1) % list.length
  return { phrase: list[index], index }
}

/** Parse the settings textarea (one phrase per line) into a phrase list. */
export function parsePhrases(text: string): string[] {
  return text.split(/\r?\n/).map((s) => s.trim()).filter((s) => s !== '')
}
