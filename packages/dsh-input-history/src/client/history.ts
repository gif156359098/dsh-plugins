/**
 * 纯函数历史导航核心：条目派生、光标行判定、导航状态机。
 * 零依赖（无 cordis / React / DOM），供 vitest 直接单测。
 */

/** 节点结构的最小视图（与 ConversationNode 结构兼容，避免依赖 dsh-llm 类型）。 */
export interface HistoryNodeLike {
  readonly kind: string
  readonly content: readonly { readonly type?: string; readonly text?: string }[]
}

/**
 * 从会话消息节点派生历史条目：user + steering 节点的 text 块拼接
 * （多块之间以换行分隔，避免文本+代码等组合回忆时粘连不可读）；
 * 空文本（含纯图片）跳过；连续重复去重；返回旧→新顺序。
 */
export function deriveEntries(nodes: readonly HistoryNodeLike[]): readonly string[] {
  const out: string[] = []
  let prev: string | null = null
  for (const node of nodes) {
    if (node.kind !== 'user' && node.kind !== 'steering') continue
    let text = ''
    for (const block of node.content) {
      if (block.type !== 'text' || typeof block.text !== 'string') continue
      if (block.text === '') continue
      if (text !== '') text += '\n'
      text += block.text
    }
    if (text.trim() === '') continue
    if (text === prev) continue
    out.push(text)
    prev = text
  }
  return out
}

/** 光标在第一行（光标前无换行）。单行恒真。 */
export function caretAtFirstLine(draft: string, caret: number): boolean {
  for (let i = 0; i < caret; i++) if (draft[i] === '\n') return false
  return true
}

/** 光标在最后一行（光标后无换行）。单行恒真。 */
export function caretAtLastLine(draft: string, caret: number): boolean {
  for (let i = caret; i < draft.length; i++) if (draft[i] === '\n') return false
  return true
}

/**
 * 导航状态。cursor 为 entries（旧→新）下标；null = 未激活。
 * 特殊值 cursor === entries.length 表示"越过最新"的过渡位置：
 * 此时草稿仍显示最新条目文本，下一次 ↓ 恢复 liveDraft 并退出激活。
 */
export interface NavState {
  readonly entries: readonly string[]
  readonly cursor: number | null
  readonly liveDraft: string
}

/** 一次导航步进的结果；draft 为 null 表示无动作（调用方放行按键）。 */
export interface StepResult {
  readonly state: NavState
  readonly draft: string | null
}

function sameEntries(a: readonly string[], b: readonly string[]): boolean {
  if (a.length !== b.length) return false
  for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) return false
  return true
}

/** 完全重置（会话切换/发送后）。 */
export function navReset(): NavState {
  return { entries: [], cursor: null, liveDraft: '' }
}

/** 编辑打断：退出导航，保留 entries（下次激活重新比较）。 */
export function navInterrupt(state: NavState): NavState {
  if (state.cursor === null) return state
  return { entries: state.entries, cursor: null, liveDraft: '' }
}

/**
 * 导航步进。激活期间若 entries 与激活时不同（期间发生了发送），
 * 视为会话变更：先弃用旧状态（navReset），再按 freshEntries 从未激活处理本次按键。
 */
export function navStep(
  state: NavState,
  dir: 'up' | 'down',
  draft: string,
  freshEntries: readonly string[],
): StepResult {
  // 激活状态与输入框内容脱节（发送等程序化 setDraft 不触发 input 事件，onInput 未及中断）：
  // 视作导航已失效，先中断，本次按键按未激活处理（↑ 从最新重新开始）。
  // 越过最新的 sentinel（cursor === entries.length）时 entries[cursor] 无定义，跳过。
  const stale =
    state.cursor !== null &&
    state.cursor < state.entries.length &&
    draft !== state.entries[state.cursor]
  const base = stale ? navInterrupt(state) : state
  const changed = base.cursor !== null && !sameEntries(base.entries, freshEntries)
  if (changed && dir === 'down') return { state: navReset(), draft: null }
  const s = changed ? navReset() : base

  if (s.cursor === null) {
    if (dir === 'down') return { state: s, draft: null }
    if (freshEntries.length === 0) return { state: s, draft: null }
    // 会话变更后 ↑ 与普通激活一致：落在最新条目（freshEntries 末尾）。
    return {
      state: { entries: freshEntries, cursor: freshEntries.length - 1, liveDraft: draft },
      draft: freshEntries[freshEntries.length - 1],
    }
  }

  if (dir === 'up') {
    if (s.cursor === 0) return { state: s, draft: null }
    const cursor = s.cursor - 1
    return { state: { ...s, cursor }, draft: s.entries[cursor] }
  }

  // down
  if (s.cursor < s.entries.length - 1) {
    const cursor = s.cursor + 1
    return { state: { ...s, cursor }, draft: s.entries[cursor] }
  }
  if (s.cursor === s.entries.length - 1) {
    // 已在最新条目：liveDraft 为空 → 一次 ↓ 直接恢复并退出；
    // 否则先进入"越过最新"过渡位置（仍显示最新文本），下一次 ↓ 再恢复 liveDraft 并退出。
    if (s.liveDraft === '') return { state: navReset(), draft: s.liveDraft }
    return { state: { ...s, cursor: s.entries.length }, draft: s.entries[s.cursor] }
  }
  // cursor === entries.length（越过最新）：恢复 liveDraft 并退出激活。
  return { state: navReset(), draft: s.liveDraft }
}
