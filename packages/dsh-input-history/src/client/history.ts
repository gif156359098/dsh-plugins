/**
 * 纯函数历史导航核心：条目派生、光标行判定、导航状态机。
 * 零依赖（无 cordis / React / DOM），供 vitest 直接单测。
 */

/** 节点结构的最小视图（与 ConversationNode 结构兼容，避免依赖 dsh-llm 类型）。 */
export interface HistoryNodeLike {
  readonly kind: string
  readonly content: readonly { readonly type?: string; readonly text?: string }[]
  /** 可选：事件 seq（官方窗口化后用于 turn 归属判定；缺失时按无区段兜底）。 */
  readonly seq?: number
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

/** 投影条目最小视图（host「dshInputHistory」投影 wire 形状；类型对齐 projection-types）。 */
export interface ProjectionEntryLike {
  readonly seq: number
  readonly time: number
  readonly turn: number
  readonly kind: string
  readonly text: string
}

/**
 * 从投影条目（旧→新）派生历史输入字符串列表：保序、trim 空跳过、连续重复去重
 * （与 deriveEntries 同规则）。投影条目已由 host 保证完整非空（仅用户来源），
 * 此处保留防御性过滤；输入为数组（投影 wire 视图）或 undefined（能力缺席）。
 */
export function deriveProjectionEntries(
  entries: readonly ProjectionEntryLike[] | undefined,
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
/** turnOutline 投影条目（值子集；官方 @deepseek-ai/dsh-session-turn-outline）。 */
export interface OutlineEntryLike {
  readonly turn: number
  /** turn/start 事件 seq（线格式为 SessionSeq 品牌数值）。 */
  readonly seq: number
  readonly prompt: string
  readonly response: string
}

/** turnOutline 投影值（host fold 状态形状；保留以兼容既有测试/调用）。 */
export interface OutlineStateLike {
  readonly turns: readonly OutlineEntryLike[]
}

/**
 * 从 turnOutline 投影派生用户输入历史（旧→新；空 prompt 跳过；连续重复去重）。
 * 数据源 = 官方右侧 timeline 锚点同源（host 全量 fold，不受「加载更早」裁剪）。
 * prompt 是有界预览（一行 rail-card），但覆盖每个 turn 的用户输入。
 * 接受客户端 wire 形状（数组）与 host 状态形状（{ turns }）两种输入。
 */
export function deriveOutlineEntries(
  outline: readonly OutlineEntryLike[] | OutlineStateLike | undefined,
): readonly string[] {
  const turns = Array.isArray(outline)
    ? outline
    : ((outline as OutlineStateLike | undefined)?.turns ?? [])
  const out: string[] = []
  let prev: string | null = null
  for (const entry of turns) {
    const text = entry.prompt.trim()
    if (text === '') continue
    if (text === prev) continue
    out.push(text)
    prev = text
  }
  return out
}

/**
 * 合并全量预览与窗口完整文本：outline 条目（全量、50 字符预览）在上，
 * window 条目（窗口内、完整）按内容前缀对齐——若某 outline 文本是窗口内
 * 某完整文本的前缀/开头，则用窗口完整文本替换（回忆更完整）；窗口外的
 * outline 条目保留预览。排序按 outline 顺序（全量序），输出旧→新。
 *
 * 目的：官方「加载更早」窗口裁剪后，outline 保证「翻得到」，窗口节点保证
 * 「翻到的文本完整」（窗口内 turn 用完整版，窗口外用预览）。
 */
export function mergeOutlineWithWindow(
  outline: readonly string[],
  window: readonly string[],
): readonly string[] {
  const windowUsed = new Array<boolean>(window.length).fill(false)
  const out: string[] = []
  for (const text of outline) {
    // 找窗口内以 outline 文本开头的完整条目（首个未用且 === 或 startsWith）
    let replaced: string | null = null
    for (let i = 0; i < window.length; i++) {
      if (windowUsed[i]) continue
      const full = window[i]
      if (full === text) {
        replaced = full
        windowUsed[i] = true
        break
      }
      if (full.startsWith(text)) {
        replaced = full
        windowUsed[i] = true
        break
      }
    }
    out.push(replaced ?? text)
  }
  return out
}

/**
 * 主数据面（dsh 0.1.2-rc.1）：turnOutline 全量骨架 + chat 窗口完整文本合并。
 *
 * 官方「折叠会话/长会话裁切」后 chat 快照 legacy.nodes 只含已加载窗口（tail page），
 * 更早的用户输入不在其中；而 turnOutline 投影是 host 全量 fold（右侧 timeline 同源），
 * 冷开即随 tail page 的 projections 块 seed，不受「加载更早」裁剪。本函数以
 * turnOutline 的 turn 序为骨架：窗口内 turn 用窗口节点完整文本（含 steering），
 * 窗口外 turn 用 outline 的 prompt 预览——保证「翻得到」且窗口内「翻到的文本完整」。
 *
 * 排序按 outline 的 turn 升序（旧→新）；窗口节点按 seq 归属 turn 区间
 * [turn.seq, nextTurn.seq)；无 outline（投影缺席/未到）时退化为窗口节点序列
 * （原 deriveEntries 语义），向后兼容。
 */
export function buildHistoryEntries(
  outline: readonly OutlineEntryLike[] | undefined,
  nodes: readonly HistoryNodeLike[],
): readonly string[] {
  const turns = outline ?? []
  const out: string[] = []
  let prev: string | null = null
  const push = (text: string) => {
    if (text.trim() === '') return
    if (text === prev) return
    out.push(text)
    prev = text
  }
  // 窗口节点按 seq 升序；无 seq 节点排最后（兜底追加）
  const sorted = [...nodes].sort(
    (a, b) => (a.seq ?? Number.MAX_SAFE_INTEGER) - (b.seq ?? Number.MAX_SAFE_INTEGER),
  )
  let cursor = 0
  for (let i = 0; i < turns.length; i++) {
    const turn = turns[i]
    const end = i + 1 < turns.length ? turns[i + 1].seq : Number.POSITIVE_INFINITY
    const group: HistoryNodeLike[] = []
    // 无 seq 节点无法归属区间，留到兜底
    while (
      cursor < sorted.length &&
      sorted[cursor].seq !== undefined &&
      sorted[cursor].seq! < end
    ) {
      group.push(sorted[cursor])
      cursor += 1
    }
    if (group.length > 0) {
      for (const text of deriveEntries(group)) push(text)
    } else {
      push(turn.prompt)
    }
  }
  // 兜底：无 seq 节点或全量节点都早于 outline（异常防御）→ 按窗口序追加
  if (cursor < sorted.length) {
    for (const text of deriveEntries(sorted.slice(cursor))) push(text)
  }
  return out
}

/**
 * 内容演进判定：等长且逐项「同源」（相等，或一方是另一方的前缀——完整文本
 * 以预览开头/预览以完整文本开头）。用于 turnOutline 预览 → 窗口完整文本替换
 * 时保持导航状态（不视为会话变更重置）。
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

/**
 * 增长容忍：fresh（新全量列表）是否由 base（旧激活列表）「头部扩展」而来。
 * 投影渐进 seed / 窗口扩窗时，更早条目出现在 fresh 头部（旧→新序），旧激活的
 * base 是 fresh 的**尾部**子序列；且同项允许「base 预览是 fresh 完整文本的
 * 前缀」（窗口补全替换）。返回 fresh 相对 base 的头部新增条数（0 = 无新增/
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
  // 内容演进容忍：turnOutline 预览 → 窗口完整文本替换时 draft 与 entries[cursor]
  // 互为前缀（draft 是旧预览/新完整文本），视为同步而非脱节。
  const current =
    state.cursor !== null && state.cursor < state.entries.length
      ? state.entries[state.cursor]
      : undefined
  const stale =
    current !== undefined &&
    draft !== current &&
    !(draft !== '' && current !== '' && (draft.startsWith(current) || current.startsWith(draft)))
  const base = stale ? navInterrupt(state) : state
  // entries 变化：若新增条目（旧→新序下新条目出现在头部，投影渐进 seed /
  // 窗口"加载更早"扩窗）→ 容忍（保留 cursor 并偏移头部增量——导航不中断）；
  // 等长逐项同源（预览→完整文本）→ 内容演进，更新 entries 保持 cursor；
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
