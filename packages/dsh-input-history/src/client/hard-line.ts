/**
 * 结构行号（几何缺失时的 DOM 兜底）：按文档结构数「光标前面 / 后面各有几个硬换行」。
 *
 * ## 为什么需要它（2026-11-30 事故）
 *
 * 视觉行判定原先只看 `Range.getBoundingClientRect()`：光标落在**空行**上时
 * Chromium 返回的是**空 client rect**（`getBoundingClientRect()` 全 0、
 * `getClientRects()` 为空数组）。`lineFromBlocks` 把「没有几何」当成单行
 * （`only`）→ ↑ 被当成「光标在首行」而劫持，把整段草稿换成历史条目。
 * 现场与竞品对照见 docs/research/2026-11-30-input-history-arrow-history-trigger-research.md。
 *
 * 但「光标前面有没有换行」这件事在 DOM 里是**确定可数**的：
 * - `<br>` 元素：官方 Lexical 的硬换行；其中 `data-lexical-managed-linebreak`
 *   是它为了让空段可见补的占位换行，**不是**用户按出来的换行，不能计数；
 * - 文本节点里的 `\n`：粘贴多行文本时官方用 `white-space: pre-wrap` 渲染；
 * - 块级元素之间的边界：多个 `<p>` 时每个块另起一行。
 *
 * 这正是 atuin 在 shell 侧的判据（「光标之前的文本是否含换行」），只是 DOM 里
 * 换行不一定是字符，所以必须数节点。
 *
 * 实现方式：在 `Range` 上做两段 `cloneContents()` 再计数——结构清晰、jsdom 可测。
 * 只在几何缺失的按键路径上调用，草稿规模下开销可忽略。
 */

/** 官方 Lexical 为空段补的占位换行（让空行有高度），不是用户换行。 */
const MANAGED_LINEBREAK_ATTRIBUTE = 'data-lexical-managed-linebreak'

/** 会把前后内容分到不同视觉行的块级标签。 */
const BLOCK_TAGS = [
  'P',
  'DIV',
  'LI',
  'BLOCKQUOTE',
  'PRE',
  'H1',
  'H2',
  'H3',
  'H4',
  'H5',
  'H6',
  'UL',
  'OL',
  'SECTION',
  'ARTICLE',
] as const

const BLOCK_SELECTOR = BLOCK_TAGS.join(',')
const PLAIN_BREAK_SELECTOR = 'br:not([' + MANAGED_LINEBREAK_ATTRIBUTE + '])'

/** 光标前后各有多少个硬换行。 */
export interface BreakCounts {
  /** 光标**之前**的硬换行数；> 0 表示光标不在首个视觉行。 */
  readonly before: number
  /** 光标**之后**的硬换行数；> 0 表示光标不在最后一个视觉行。 */
  readonly after: number
}

/** 数一段克隆内容里的硬换行（`<br>` + 文本换行符 + 块边界）。 */
export function countBreaks(fragment: DocumentFragment): number {
  const plainBreaks = fragment.querySelectorAll(PLAIN_BREAK_SELECTOR).length
  const text = fragment.textContent ?? ''
  let newlines = 0
  for (let index = 0; index < text.length; index += 1) {
    if (text[index] === '\n') newlines += 1
  }
  // 块边界只数「叶子块」（内部没有块级后代），否则嵌套块会把同一处边界数两遍。
  const leafBlocks = Array.from(fragment.querySelectorAll(BLOCK_SELECTOR)).filter(
    (element) => element.querySelector(BLOCK_SELECTOR) === null,
  )
  const blockBreaks = Math.max(0, leafBlocks.length - 1)
  return plainBreaks + newlines + blockBreaks
}

/**
 * 数出光标前后的硬换行数；无法判定（非折叠选区、Range 边界不在 editable 内、
 * 克隆失败）返回 null，由调用方按「未知」保守放行。
 *
 * @param editable - 官方 composer 的编辑面（带 `data-phase` 的 contenteditable 根）。
 * @param range - 当前 selection 的 Range，必须落在 editable 内。
 */
export function structuralBreaks(editable: HTMLElement, range: Range): BreakCounts | null {
  if (!range.collapsed) return null
  // 边界不在编辑面内说明拿到的不是 composer 光标（防御性拒绝，避免按错树计数）。
  if (!editable.contains(range.startContainer) || !editable.contains(range.endContainer)) {
    return null
  }
  const doc = editable.ownerDocument
  try {
    const before = doc.createRange()
    before.selectNodeContents(editable)
    before.setEnd(range.startContainer, range.startOffset)
    const after = doc.createRange()
    after.selectNodeContents(editable)
    after.setStart(range.endContainer, range.endOffset)
    return {
      before: countBreaks(before.cloneContents()),
      after: countBreaks(after.cloneContents()),
    }
  } catch {
    return null
  }
}
