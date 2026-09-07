/**
 * 视觉行判定（Claude Code 语义）：键盘历史导航的拦截依据是「光标是否位于
 * 编辑器第一/最后视觉行」，而非字符串换行数——Lexical 多块（跨 <p>）下
 * Range.toString() 不产生换行，且空行/soft-wrap 场景只有视觉坐标才准确。
 *
 * 实现：collapsed caret rect（getBoundingClientRect）与首/末内容块 rect 的
 * 行高 band 比较（±0.6 行容差）；空块（<p><br></p>）亦有 rect，空行场景正确。
 * 纯函数 lineFromRects 可单测（mock rect 数据）；resolveVisualLine 是 DOM 薄层。
 */

/** 光标视觉位置：first/last 为边界行，only 为单行同属首末，middle 为中间行。 */
export type VisualLine = 'first' | 'last' | 'only' | 'middle'

/** 守卫纯逻辑：↑ 仅光标在首视觉行时拦截；↓ 仅末视觉行时拦截。 */
export function arrowAllowed(dir: 'up' | 'down', line: VisualLine): boolean {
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
 * - 空表面/无几何 caret：按单行（only）。
 */
export function lineFromBlocks(
  caret: CaretRectLike,
  blocks: readonly BlockRectLike[],
  lineHeight: number,
): VisualLine {
  if (blocks.length === 0) return 'only'
  const lh = lineHeight > 0 ? lineHeight : 24
  const bTop = blocks[0].top
  const bBottom = blocks[blocks.length - 1].bottom
  // collapsed caret 无几何（空输入框/未渲染）：单行语义（有内容时真实交互必有几何）
  if (caret.width === 0 && caret.height === 0 && caret.top === 0 && caret.bottom === 0)
    return 'only'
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

/** DOM 薄层：解析 contenteditable 当前光标视觉位置（兼容块/单块多行/空）。 */
export function resolveVisualLine(editable: HTMLElement): VisualLine {
  const sel = window.getSelection()
  if (sel === null || sel.rangeCount === 0) return 'middle'
  const anchor = sel.anchorNode
  if (anchor === null || !editable.contains(anchor)) return 'middle'
  const range = sel.getRangeAt(0)
  const caret = range.getBoundingClientRect()
  const blocks = Array.from(editable.children).map((el) => el.getBoundingClientRect())
  const style = window.getComputedStyle(editable)
  const lineHeight = parseFloat(style.lineHeight) || 24
  return lineFromBlocks(
    { top: caret.top, bottom: caret.bottom, width: caret.width, height: caret.height },
    blocks.map((r) => ({ top: r.top, bottom: r.bottom })),
    lineHeight,
  )
}
