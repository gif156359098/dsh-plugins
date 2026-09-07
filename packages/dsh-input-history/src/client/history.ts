/**
 * 纯函数历史导航核心：条目派生、光标行判定（textarea 近似）、导航状态机。
 * 零依赖（无 cordis / React / DOM），供 vitest 直接单测。
 *
 * v2：删除 turnOutline 预览/窗口合并/扩窗相关函数（数据面改为 host 索引 +
 * client 缓存）；保留导航状态机与既有派生/判定语义。
 */

/** 节点结构的最小视图（与 ConversationNode 结构兼容，避免依赖 dsh-llm 类型）。 */
export interface HistoryNodeLike {
  readonly kind: string
  readonly content: readonly { readonly type?: string; readonly text?: string }[]
  /** 可选：事件 seq（官方窗口化后用于增量判定；缺失时按无区段兜底）。 */
  readonly seq?: number
}

/** 提取单个节点的完整文本（多 text 块以换行拼接；非 text/空块忽略）。 */
export function nodeText(node: HistoryNodeLike): string {
  let text = ''
  for (const block of node.content) {
    if (block.type !== 'text' || typeof block.text !== 'string') continue
    if (block.text === '') continue
    if (text !== '') text += '\n'
    text += block.text
  }
  return text
}

/**
 * 从会话消息节点派生历史条目：user + steering 节点的 text 块拼接
 * （多块之间以换行分隔，避免文本+代码等组合回忆时粘连不可读）；
 * 空文本（含纯图片）跳过；连续重复去重；返回旧→新顺序。
 * （v2 降级面：数据通道查询失败时的 chat 窗口节点派生。）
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

/** 历史记录最小视图（host /api 响应条目形状）。 */
export interface HistoryRecordLike {
  readonly seq: number
  readonly time: number
  readonly turn: number
  readonly text: string
}

/**
 * 从历史记录（旧→新）派生历史输入字符串列表：保序、trim 空跳过、连续重复
 * 去重（与 deriveEntries 同规则）。输入为数组或 undefined（能力缺席）。
 */
export function deriveHistoryTexts(
  entries: readonly HistoryRecordLike[] | undefined,
): readonly string[] {
  const out: string[] = []
  let prev: string | null = null
  for (const entry of entries ?? []) {
    const text = entry.text
    if (text.trim() === '') continue
    if (text === prev) continue
    out.push(text)
    prev = text
  }
  return out
}

/**
 * 内容演进判定：等长且逐项「同源」（相等，或一方是另一方的前缀）。
 * 用于缓存内容更新（同条目文本被规范化/替换）时保持导航状态。
 */
export function sameOrderEvolution(base: readonly string[], fresh: readonly string[]): boolean {
  if (base.length !== fresh.length) return false
  for (let i = 0; i < base.length; i++) {
    const b = base[i]
    const f = fresh[i]
    if (b === f) continue
    if (f.startsWith(b)) continue
    if (b.startsWith(f)) continue
    return false
  }
  return true
}

/** 光标在第一行（光标前无换行）。单行恒真。textarea 近似判定。 */
export function caretAtFirstLine(draft: string, caret: number): boolean {
  for (let i = 0; i < caret; i++) if (draft[i] === '\n') return false
  return true
}

/** 光标在最后一行（光标后无换行）。单行恒真。textarea 近似判定。 */
export function caretAtLastLine(draft: string, caret: number): boolean {
  for (let i = caret; i < draft.length; i++) if (draft[i] === '\n') return false
  return true
}

/**
 * textarea 表面的视觉行近似（基于字符串换行；无 DOM 块模型，soft-wrap
 * 属于已知近似）：'only' 单行、first/last 边界行、middle 中间行。
 */
export function visualLineFromText(
  draft: string,
  caret: number,
): 'first' | 'last' | 'only' | 'middle' {
  const first = caretAtFirstLine(draft, caret)
  const last = caretAtLastLine(draft, caret)
  if (first && last) return 'only'
  if (first) return 'first'
  if (last) return 'last'
  return 'middle'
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

/**
 * 增长容忍：fresh（新全量列表）是否由 base（旧激活列表）「头部扩展」而来。
 * 缓存渐进加载时，更早条目出现在 fresh 头部（旧→新序），旧激活的
 * base 是 fresh 的**尾部**子序列；且同项允许「base 文本是 fresh 完整文本的
 * 前缀」（内容补全替换）。返回 fresh 相对 base 的头部新增条数（0 = 无新增/
 * 纯内容变化，调用方按会话变更重置）。
 * @returns 头部新增条数；非扩展（内容实质变化或 fresh 短于 base）返回 0。
 */
export function leadingGrowth(fresh: readonly string[], base: readonly string[]): number {
  if (fresh.length < base.length) return 0
  const delta = fresh.length - base.length
  for (let i = 0; i < base.length; i++) {
    const f = fresh[delta + i]
    const b = base[i]
    if (f === b) continue
    if (f.startsWith(b)) continue
    if (b.startsWith(f)) continue
    return 0
  }
  return delta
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
 * 导航步进。激活期间若 entries 与激活时不同（期间发生了发送/缓存增量），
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
  // 内容演进容忍：缓存补全替换时 draft 与 entries[cursor] 互为前缀，视为同步。
  const current =
    state.cursor !== null && state.cursor < state.entries.length
      ? state.entries[state.cursor]
      : undefined
  const stale =
    current !== undefined &&
    draft !== current &&
    !(draft !== '' && current !== '' && (draft.startsWith(current) || current.startsWith(draft)))
  const base = stale ? navInterrupt(state) : state
  // entries 变化：若新增条目（旧→新序下新条目出现在头部，缓存渐进加载/补全）
  // → 容忍（保留 cursor 并偏移头部增量——导航不中断）；
  // 等长逐项同源（内容替换）→ 内容演进，更新 entries 保持 cursor；
  // 内容实质变化（发送新消息）→ 会话变更，重置。
  const grew = base.cursor !== null ? leadingGrowth(freshEntries, base.entries) : 0
  const evolved =
    base.cursor !== null &&
    grew === 0 &&
    !sameEntries(base.entries, freshEntries) &&
    sameOrderEvolution(base.entries, freshEntries)
  const changed =
    base.cursor !== null && !sameEntries(base.entries, freshEntries) && grew === 0 && !evolved
  if (changed && dir === 'down') return { state: navReset(), draft: null }
  const s = changed
    ? navReset()
    : grew > 0 && base.cursor !== null
      ? { entries: freshEntries, cursor: base.cursor + grew, liveDraft: base.liveDraft }
      : evolved
        ? { ...base, entries: freshEntries }
        : base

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
