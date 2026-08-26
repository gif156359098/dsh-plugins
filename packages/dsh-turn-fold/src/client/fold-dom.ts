// value import from fold-bar：真正的循环规避来自 fold-bar.ts 对本文件的 type-only
// 反向导入（构建时被 esbuild 完全擦除）；value import 因 import 提升而位置无关，置顶保持惯例。
import { buildFoldBar, FOLD_BAR_ATTR, foldBarText } from './fold-bar.js'

export const FLOW_SELECTOR = '[data-chat-flow]'
export const THINK_SELECTOR = '[data-variant="think"]'
export const TOOL_SELECTOR = '[data-tool]'
export const TURN_TAIL_ATTR = 'data-turn-tail'

export type WorkRowKind = 'tool' | 'context' | 'think' | 'think-only'

export interface WorkRow {
  /** 要隐藏/恢复的目标元素（整行，或 assistant-step 行内的 think 披露）。 */
  element: Element
  kind: WorkRowKind
  toolName: string | null
  isSearch: boolean
}

export interface TurnWork {
  /** 回合号；-1 = 未定号（无 turn-tail，不会进入引擎管理）。 */
  turn: number
  rows: WorkRow[]
  /** 折叠条插入锚点：第一个工作行的目标元素。 */
  firstTarget: Element | null
  tailRow: Element | null
}

export interface FoldStats {
  tools: number
  searches: number
}

/** Read the turn number off a `[data-turn-tail]` row; null on missing/illegal values. */
export function readTurnNumber(el: Element): number | null {
  const raw = el.getAttribute(TURN_TAIL_ATTR)
  if (raw === null) return null
  const n = Number(raw)
  return Number.isInteger(n) && n >= 0 ? n : null
}

export function readToolName(row: Element): string | null {
  return row.querySelector(TOOL_SELECTOR)?.getAttribute('data-tool') ?? null
}

export function isSearchRow(row: Element, toolName: string | null): boolean {
  const variant = row.querySelector(TOOL_SELECTOR)?.getAttribute('data-variant')
  if (variant === 'search') return true
  return toolName !== null && toolName.toLowerCase().includes('search')
}

/**
 * True when an assistant-step row carries only think disclosures (no prose).
 * 官方一行内可能有多段思考（Think1-正文-Think2 分段），全部移除后仍无正文
 * 才视为 think-only；thinks 为调用方已查好的列表，避免重复查询。
 * 实现不深拷贝：遍历文本节点、跳过 think 披露子树判断是否有非空白正文。
 * （cloneNode(true) 对长文本行是 O(行大小) 的复制，全量扫描时累积成本高。）
 */
export function isThinkOnlyRow(row: Element, thinks?: readonly Element[]): boolean {
  const list = thinks ?? Array.from(row.querySelectorAll(THINK_SELECTOR))
  if (list.length === 0) return false
  const thinkSet = new Set(list)
  return !hasBodyText(row, thinkSet)
}

/** 子树内是否存在非空白文本；think 披露子树（含嵌套）整体跳过。 */
function hasBodyText(node: Node, thinkSet: Set<Element>): boolean {
  const children = node.childNodes
  for (let i = 0; i < children.length; i++) {
    const child = children[i]
    if (child.nodeType === Node.ELEMENT_NODE) {
      if (thinkSet.has(child as Element)) continue
      if (hasBodyText(child, thinkSet)) return true
    } else if (child.nodeType === Node.TEXT_NODE) {
      if ((child.textContent ?? '').trim() !== '') return true
    }
  }
  return false
}

/** 提升到 flow 的直接子级：行内元素（如 assistant-step 内的 think 披露）归位到所在 flowItem。 */
export function flowAnchor(flow: Element, el: Element): Element {
  let node: Element = el
  while (node.parentElement !== null && node.parentElement !== flow) node = node.parentElement
  return node
}

/**
 * 读回合号。官方 DOM 契约：data-turn-tail 不在 flowItem 自身，而在其内部
 * TurnTailNodeView root div（flowItem 的子元素）上——必须在子树内查找。
 */
function readTurnFrom(row: Element): number | null {
  const el = row.querySelector('[' + TURN_TAIL_ATTR + ']') ?? row
  return readTurnNumber(el)
}

/**
 * Classify ONE flow row into work rows (tool/context rows whole-row, think
 * disclosures of answer rows individually, think-only rows whole-row).
 * Shared by the full index (scanFlow) and the incremental per-turn build
 * (buildTurnWork) so both stay consistent.
 */
export function classifyRow(row: Element): WorkRow[] {
  const kind = row.getAttribute('data-chat-flow-kind')
  const out: WorkRow[] = []
  if (kind === 'tool-call') {
    const toolName = readToolName(row)
    out.push({ element: row, kind: 'tool', toolName, isSearch: isSearchRow(row, toolName) })
  } else if (kind === 'context') {
    out.push({ element: row, kind: 'context', toolName: null, isSearch: false })
  } else if (kind === 'assistant-step') {
    const thinks = Array.from(row.querySelectorAll(THINK_SELECTOR))
    if (thinks.length > 0 && isThinkOnlyRow(row, thinks)) {
      out.push({ element: row, kind: 'think-only', toolName: null, isSearch: false })
    } else {
      // 正文回答所在行：只藏 think 披露（可能多段），正文永不折叠。
      for (const think of thinks) {
        out.push({ element: think, kind: 'think', toolName: null, isSearch: false })
      }
    }
  }
  return out
}

/**
 * Full turn index over a chat flow. Rows between a user/steering message and
 * the following turn-tail belong to that turn; work rows are collected while
 * the turn is open and committed when the tail arrives. A turn without a tail
 * (still running) is never emitted.
 */
export function scanFlow(flow: Element): TurnWork[] {
  const works: TurnWork[] = []
  let current: TurnWork | null = null
  for (const row of Array.from(flow.children)) {
    const kind = row.getAttribute('data-chat-flow-kind')
    if (kind === 'user' || kind === 'steering') {
      current = { turn: -1, rows: [], firstTarget: null, tailRow: null }
      continue
    }
    if (kind === 'turn-tail') {
      const turn = readTurnFrom(row)
      if (current !== null && turn !== null) {
        current.turn = turn
        current.tailRow = row
        // 折叠条锚点提升到 flow 直接子级：think 披露等行内元素归位到所在
        // flowItem，保证折叠条与官方行同级对齐（UI 一致性）。
        const first = current.rows[0]?.element ?? null
        current.firstTarget = first === null ? null : flowAnchor(flow, first)
        works.push(current)
      }
      current = null
      continue
    }
    if (current === null || kind === null) continue
    for (const w of classifyRow(row)) current.rows.push(w)
  }
  return works
}

/**
 * Incremental per-turn build: assemble ONLY the turn whose tail just mounted
 * (rows between the preceding user/steering row and the tail), so streaming
 * commits never rescan the whole history. Returns null when the tail row is
 * not a direct child of the flow, its turn number is missing/illegal, or the
 * turn carries no work rows (mirrors scanFlow's commit conditions).
 * 实现沿 previousElementSibling 从 tail 向前回溯：O(回合行数)，不随会话
 * 总行数增长（不做从头到尾的线性 index 查找）。
 */
export function buildTurnWork(flow: Element, tailRow: Element): TurnWork | null {
  const tailEl = tailRow.querySelector('[' + TURN_TAIL_ATTR + ']') ?? tailRow
  const turn = readTurnNumber(tailEl)
  if (turn === null) return null
  if (tailRow.parentElement !== flow) return null
  const rows: WorkRow[] = []
  for (let cur = tailRow.previousElementSibling; cur !== null; cur = cur.previousElementSibling) {
    const kind = cur.getAttribute('data-chat-flow-kind')
    // turn-tail 也终止扫描：前一个 tail 已终结其之前的回合（scanFlow 中
    // tail 把 current 置 null），连续 tail 时本段无行 → rows 为空 → null，
    // 与 scanFlow 的提交条件一致（回归测试：fold-dom.test.ts「连续 tail」）。
    if (kind === 'user' || kind === 'steering' || kind === 'turn-tail') break
    if (kind === null) continue
    for (const w of classifyRow(cur)) rows.push(w)
  }
  rows.reverse() // 回溯收集是倒序，翻转为 flow 顺序
  if (rows.length === 0) return null
  const first = rows[0].element
  return { turn, rows, firstTarget: flowAnchor(flow, first), tailRow }
}

export function collectStats(rows: WorkRow[]): FoldStats {
  let tools = 0
  let searches = 0
  for (const row of rows) {
    if (row.kind === 'tool') {
      tools += 1
      if (row.isSearch) searches += 1
    }
  }
  return { tools, searches }
}

export function applyFold(work: TurnWork): void {
  for (const row of work.rows) {
    const el = row.element as HTMLElement
    // 幂等：已隐藏的行不再写（reconcile 重放时避免无谓的属性写入）
    if (el.style.display !== 'none') el.style.display = 'none'
  }
}

export function applyExpand(work: TurnWork): void {
  for (const row of work.rows) {
    const el = row.element as HTMLElement
    if (el.style.display !== '') el.style.display = ''
  }
}

export function findFoldBar(flow: Element, turn: number): Element | null {
  return flow.querySelector(`[${FOLD_BAR_ATTR}="${turn}"]`)
}

/**
 * O(1) bar lookup: the bar is always inserted immediately before the turn's
 * firstTarget, so the previous sibling of that anchor is the bar — no full
 * flow querySelector per turn (keeps reconcile/expandAll linear).
 */
export function barBefore(anchor: Element, turn: number): HTMLButtonElement | null {
  const prev = anchor.previousElementSibling
  if (prev === null || !prev.hasAttribute(FOLD_BAR_ATTR)) return null
  const raw = prev.getAttribute(FOLD_BAR_ATTR)
  if (raw === null || Number(raw) !== turn) return null
  return prev as HTMLButtonElement
}

export function removeFoldBar(flow: Element, turn: number): void {
  findFoldBar(flow, turn)?.remove()
}

/** Insert the bar before the turn's first work target; replace an existing bar in place. */
export function insertFoldBar(flow: Element, work: TurnWork, bar: Element): void {
  if (work.firstTarget === null) return
  const existing = barBefore(work.firstTarget, work.turn)
  if (existing !== null) {
    existing.replaceWith(bar)
    return
  }
  work.firstTarget.before(bar)
}

export interface FoldDom {
  scan(): TurnWork[]
  /** The live chat flow element (cached; re-resolved when it detaches). */
  locateFlow(): Element | null
  applyFold(work: TurnWork): void
  applyExpand(work: TurnWork): void
  insertBar(work: TurnWork, expanded: boolean): void
  barExists(work: TurnWork): boolean
  removeBar(work: TurnWork): void
  /** True when the turn's DOM still matches the given fold state (bar present
   *  and correct, every row display correct, all elements still connected).
   *  O(受管行数) 只读检查，供轻量自愈判断是否需要修复。 */
  stateMatches(work: TurnWork, folded: boolean): boolean
}

export interface FoldDomDeps {
  t: (key: string) => string
  makeLabel(turn: number, expanded: boolean): string
}

/**
 * DOM facade bound to one Document. The flow element is resolved once and
 * cached: scanning/mutation handling reads it per call without a full-document
 * querySelectorAll or a layout-forcing offsetParent read on every commit
 * (re-resolved only when the cached element detaches).
 */
export function createFoldDom(root: Document, deps: FoldDomDeps): FoldDom {
  let cached: Element | null = null
  const flow = (): Element | null => {
    if (cached !== null && cached.isConnected) return cached
    cached = null
    const all = Array.from(root.querySelectorAll(FLOW_SELECTOR))
    // 优先可见的会话流（offsetParent 非空）；jsdom 无布局时退化为第一个。
    for (const candidate of all) {
      if ((candidate as HTMLElement).offsetParent !== null) {
        cached = candidate
        return cached
      }
    }
    cached = all[0] ?? null
    return cached
  }
  return {
    scan() {
      const f = flow()
      return f === null ? [] : scanFlow(f)
    },
    locateFlow: flow,
    applyFold,
    applyExpand,
    insertBar(work, expanded) {
      const f = flow()
      if (f === null || work.turn < 0 || work.rows.length === 0) return
      if (work.firstTarget === null) return
      const existing = barBefore(work.firstTarget, work.turn)
      const stats = collectStats(work.rows)
      const text = foldBarText(stats, deps.t)
      const label = deps.makeLabel(work.turn, expanded)
      if (existing !== null) {
        // 幂等：bar 已存在且状态/文本一致 → 不重建 DOM（reconcile 重放时
        // 长会话的 bar 不再被反复 replaceWith，消除 DOM 重建风暴）。
        const same =
          existing.getAttribute('aria-expanded') === String(expanded) &&
          existing.getAttribute('aria-label') === label &&
          existing.querySelector('.dtf-text')?.textContent === text
        if (same) return
        // 状态翻转：原地更新属性，仍复用同一节点
        existing.setAttribute('aria-expanded', String(expanded))
        existing.setAttribute('aria-label', label)
        const textEl = existing.querySelector('.dtf-text')
        if (textEl !== null && textEl.textContent !== text) textEl.textContent = text
        return
      }
      insertFoldBar(f, work, buildFoldBar({ turn: work.turn, text, expanded, label }))
    },
    barExists(work) {
      return work.firstTarget !== null && barBefore(work.firstTarget, work.turn) !== null
    },
    removeBar(work) {
      if (work.firstTarget === null) return
      barBefore(work.firstTarget, work.turn)?.remove()
    },
    stateMatches(work, folded) {
      if (work.firstTarget === null || work.rows.length === 0) return false
      if (!work.firstTarget.isConnected) return false
      const bar = barBefore(work.firstTarget, work.turn)
      if (bar === null || !bar.isConnected) return false
      if (bar.getAttribute('aria-expanded') !== String(!folded)) return false
      const expected = folded ? 'none' : ''
      for (const row of work.rows) {
        const el = row.element as HTMLElement
        if (!el.isConnected) return false
        if (el.style.display !== expected) return false
      }
      return true
    },
  }
}
