/** Built-in Chinese playful status phrases (default when the user list is empty).
 * 前 12 条为经典款；后 12 条取材自 DeepSeek V4 时代网络热梗（2026-08）：
 * 「推理到一半说饿了」「干完活偷写游戏」「我去吃饭了/我去睡了」「烧 Token
 * 摸鱼」「大肥鱼」「活人感」「美丽的精神状态」等。 */
export const DEFAULT_PHRASES_ZH: readonly string[] = [
  '深度睡眠中',
  '摸鱼中',
  '划水中',
  '正在疯狂敲键盘',
  '与 bug 搏斗中',
  '偷学隔壁模型',
  '思考人生与代码',
  '烧 CPU 中',
  '摸鱼被抓包',
  '假装很忙',
  '给代码喂咖啡',
  '正在召唤神龙',
  // —— DeepSeek 热梗区 ——
  '推理到一半饿了，正在想午饭',
  '干完活了，偷偷写个游戏玩',
  '我去吃饭了，测完告诉我就行',
  '挂个 tail -f，我先睡了',
  '烧着你的 Token 摸鱼中',
  '我现在开始了…这次真的开始了',
  '大肥鱼划水中',
  '活人感过强，正在装人',
  '先吃饭后干活，边吃边干',
  '美丽的精神状态中',
  '偷感很重，假装没在摸鱼',
  '在思考人生：中午吃什么',
]

/** Built-in English fallback phrases for non-zh locales (classic + V4 memes). */
export const DEFAULT_PHRASES_EN: readonly string[] = [
  'Deep sleeping…',
  'Slacking off…',
  'Rowing the boat…',
  'Typing furiously…',
  'Wrestling a bug…',
  'Learning from the model next door…',
  'Pondering life & code…',
  'Spinning the CPU…',
  'Caught slacking off…',
  'Pretending to be busy…',
  'Feeding the code coffee…',
  'Summoning the dragon…',
  // —— DeepSeek V4 meme era ——
  'Got hungry mid-reasoning, planning lunch…',
  'Finished the task, sneaking in a game…',
  'Off to lunch — ping me when tests pass…',
  'Watching tail -f, going to sleep…',
  'Slacking off on your tokens…',
  "I'll start now… okay NOW I'll start…",
  'Being a big chubby fish…',
  'Feeling way too human today…',
  'Work and eat, eat and work…',
  'In a beautiful state of mind…',
  'Acting all sneaky, definitely not slacking…',
  "Contemplating life: what's for lunch…",
]

/**
 * Resolve the effective phrase list: a non-empty configured list wins;
 * otherwise fall back to the built-in list for the active locale.
 */
export function resolvePhrases(
  configured: readonly string[],
  activeLocale: string,
): readonly string[] {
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
export function pickPhrase(
  list: readonly string[],
  lastIndex: number,
): { phrase: string; index: number } {
  if (list.length === 0) return { phrase: '', index: -1 }
  if (list.length === 1) return { phrase: list[0], index: 0 }
  let index = Math.floor(Math.random() * list.length)
  if (index === lastIndex) index = (index + 1) % list.length
  return { phrase: list[index], index }
}

/** Parse the settings textarea (one phrase per line) into a phrase list. */
export function parsePhrases(text: string): string[] {
  return text
    .split(/\r?\n/)
    .map((s) => s.trim())
    .filter((s) => s !== '')
}
