/**
 * 视觉行判定（Claude Code 语义）：键盘历史导航的拦截依据是「光标是否位于
 * 编辑器第一/最后视觉行」，而非字符串换行数——Lexical 多块（跨 <p>）下
 * Range.toString() 不产生换行，且空行/soft-wrap 场景只有视觉坐标才准确。
 *
 * ## 两级判定（2026-11-30 修复）
 *
 * 1. **有几何** → caret rect 与首/末内容块 rect 的行高 band 比较（±0.6 行容差），
 *    能正确处理 soft-wrap 与多行块；
 * 2. **无几何** → 空行、元素边界、换行符边界上的 collapsed caret 拿不到 rect
 *    （这是浏览器的正常行为，不是「未渲染」）。此时退回 DOM 结构：
 *    数光标前后各有几个硬换行（见 hard-line.ts，判据同 atuin 的 shell 实现）。
 *
 * 两级都判不出来时返回 'unknown'：**unknown 不拦截**——拦截会覆盖用户草稿，
 * 是破坏性动作，默认必须「不动作」；唯一例外由 arrowAllowed 判（空草稿）。
 *
 * 事故现场与竞品对照：docs/research/2026-11-30-input-history-arrow-history-trigger-research.md
 */
import { structuralBreaks } from './hard-line.js'

/**
 * 光标视觉位置：first/last 为边界行，only 为单行同属首末，middle 为中间行；
 * unknown 表示几何与结构都判不出来（调用方按「保守放行」处理）。
 */
export type VisualLine = 'first' | 'last' | 'only' | 'middle' | 'unknown'

/**
 * 守卫纯逻辑：↑ 仅光标在首视觉行时拦截；↓ 仅末视觉行时拦截。
 *
 * unknown（判不出行号）时一律**放行**：宁可让官方编辑器移动光标，也不能
 * 因为一次误判把用户已输入的草稿整段换掉。唯一例外是**草稿为空**——视觉上的
 * 空输入框按 ↑ 翻历史是本插件的主用例（官方 InputState.draft 为空串，
 * DOM 兜底路径的 '\n' 已由 normalizeDraft 归一）。
 *
 * @param dir - 方向。
 * @param line - resolveVisualLine 的判定结果。
 * @param draft - 当前草稿（只用于 unknown 分支判空）。
 */
export function arrowAllowed(dir: 'up' | 'down', line: VisualLine, draft = ''): boolean {
  if (line === 'unknown') return draft.trim() === ''
  if (dir === 'up') return line === 'first' || line === 'only'
  return line === 'last' || line === 'only'
}

/**
 * 多块场景的 band 判定（deprecated——lineFromBlocks 已兼容单块多行）。
 * 由矩形数据判定视觉行（纯函数）：
 * - caret：collapsed 插入符矩形；
 * - first/last：首/末内容块矩形（块高可能含 soft-wrap 多行——band 只取
 *   首/末一个行高，块内换行光标自然落入 middle）；
 * - lineHeight：行高（band 容差的基准）。
 */
export function lineFromRects(
  caretTop: number,
  caretBottom: number,
  firstTop: number,
  firstBottom: number,
  lastTop: number,
  lastBottom: number,
  lineHeight: number,
): VisualLine {
  const lh = lineHeight > 0 ? lineHeight : 24
  const onFirst = caretTop <= firstTop + lh * 0.6
  const onLast = caretBottom >= lastBottom - lh * 0.6
  if (onFirst && onLast) return 'only'
  if (onFirst) return 'first'
  if (onLast) return 'last'
  return 'middle'
}

/** 单块多行（Lexical <p> 内 <br>）行号判定所需的矩形数据。 */
export interface CaretRectLike {
  readonly top: number
  readonly bottom: number
  readonly width: number
  readonly height: number
}

export interface BlockRectLike {
  readonly top: number
  readonly bottom: number
}

/**
 * 由 caret rect 与首/末块 rect 判定视觉行（纯函数）。
 * 兼容三种官方 composer 结构：
 * - 单块多行（Lexical <p> 内 <br>，Shift+Enter）：按块内视觉行号；
 * - 多块（多 <p> 或 chip 等）：首/末块 band 判定；
 * - 空表面/无几何 caret：返回 'unknown'（交给调用方走结构兜底，而不是伪装成单行）。
 */
export function lineFromBlocks(
  caret: CaretRectLike,
  blocks: readonly BlockRectLike[],
  lineHeight: number,
): VisualLine {
  // collapsed caret 无几何：空行 / 元素边界 / 换行符边界上的正常光标就是这种形态。
  // 这里**不能**返回 'only'（那等于说"光标在首行"），否则 ↑ 会误触并覆盖草稿；
  // 交给 resolveVisualLine 用 DOM 结构继续判定。
  if (caret.width === 0 && caret.height === 0 && caret.top === 0 && caret.bottom === 0) {
    return 'unknown'
  }
  // 没有块矩（结构未知，例如内容挂在文本节点上或子元素全部隐藏）：同样交给结构兜底。
  if (blocks.length === 0) return 'unknown'
  const lh = lineHeight > 0 ? lineHeight : 24
  const bTop = blocks[0].top
  const bBottom = blocks[blocks.length - 1].bottom
  if (blocks.length === 1) {
    const lineNo = Math.round((caret.top - bTop) / lh)
    const totalLines = Math.max(1, Math.round((bBottom - bTop) / lh))
    const atFirst = lineNo <= 0
    const atLast = lineNo >= totalLines - 1
    if (atFirst && atLast) return 'only'
    if (atFirst) return 'first'
    if (atLast) return 'last'
    return 'middle'
  }
  // 多块：首/末块行高 band（±0.6 行容差），块内 wrap 落入 middle
  const onFirst = caret.top <= bTop + lh * 0.6
  const onLast = caret.bottom >= bBottom - lh * 0.6
  if (onFirst && onLast) return 'only'
  if (onFirst) return 'first'
  if (onLast) return 'last'
  return 'middle'
}

/** 由硬换行数判定视觉行：前后都没有换行才是单行。 */
export function visualLineFromBreaks(before: number, after: number): VisualLine {
  if (before === 0 && after === 0) return 'only'
  if (before === 0) return 'first'
  if (after === 0) return 'last'
  return 'middle'
}

/**
 * 行高：优先用 computed line-height；为 `normal`（parseFloat 得 NaN）时
 * 用字号 × 1.4 近似，比死写 24 更贴近真实行高。
 */
function resolveLineHeight(style: CSSStyleDeclaration): number {
  const declared = Number.parseFloat(style.lineHeight)
  if (Number.isFinite(declared) && declared > 0) return declared
  const fontSize = Number.parseFloat(style.fontSize)
  return Number.isFinite(fontSize) && fontSize > 0 ? fontSize * 1.4 : 24
}

/**
 * 块矩：只取**有 client rect** 的子元素。
 * display:none 的装饰/slot 节点矩形恒为 0,0,0,0，若混进 blocks 会把
 * bTop/bBottom 拉成 0，让首/末行判定恒真或恒假（见事故报告 D4）。
 */
export function measurableBlocks(editable: HTMLElement): BlockRectLike[] {
  const blocks: BlockRectLike[] = []
  for (const element of Array.from(editable.children)) {
    if (element.getClientRects().length === 0) continue
    const rect = element.getBoundingClientRect()
    blocks.push({ top: rect.top, bottom: rect.bottom })
  }
  return blocks
}

/**
 * DOM 薄层：解析 contenteditable 当前光标视觉位置。
 * 先走几何（能正确处理 soft-wrap），几何缺失再走 DOM 结构，都判不出 → 'unknown'。
 */
export function resolveVisualLine(editable: HTMLElement): VisualLine {
  const selection = window.getSelection()
  if (selection === null || selection.rangeCount === 0) return 'unknown'
  const anchor = selection.anchorNode
  if (anchor === null || !editable.contains(anchor)) return 'unknown'
  const range = selection.getRangeAt(0)
  // 非折叠选区（Shift+↑ 扩展、鼠标拖选）：↑/↓ 在用户语义里是「折叠光标」，
  // 不能让插件顺手把草稿换掉 —— 直接放行给编辑器（Chrome DevTools / Element 同款守卫）。
  if (!range.collapsed) return 'unknown'
  try {
    const caret = range.getBoundingClientRect()
    const blocks = measurableBlocks(editable)
    const style = window.getComputedStyle(editable)
    const byRect = lineFromBlocks(
      { top: caret.top, bottom: caret.bottom, width: caret.width, height: caret.height },
      blocks,
      resolveLineHeight(style),
    )
    if (byRect !== 'unknown') return byRect
  } catch {
    /* 几何读取失败 → 走结构兜底 */
  }
  // 几何缺失（空行/元素边界/换行符边界）：按 DOM 结构数硬换行。
  const breaks = structuralBreaks(editable, range)
  if (breaks === null) return 'unknown'
  return visualLineFromBreaks(breaks.before, breaks.after)
}
