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
 */
export function isThinkOnlyRow(row: Element, thinks?: readonly Element[]): boolean {
  const list = thinks ?? Array.from(row.querySelectorAll(THINK_SELECTOR))
  if (list.length === 0) return false
  const clone = row.cloneNode(true) as Element
  for (const el of Array.from(clone.querySelectorAll(THINK_SELECTOR))) el.remove()
  return (clone.textContent ?? '').trim() === ''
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
    if (kind === 'tool-call') {
      const toolName = readToolName(row)
      current.rows.push({ element: row, kind: 'tool', toolName, isSearch: isSearchRow(row, toolName) })
    } else if (kind === 'context') {
      current.rows.push({ element: row, kind: 'context', toolName: null, isSearch: false })
    } else if (kind === 'assistant-step') {
      const thinks = Array.from(row.querySelectorAll(THINK_SELECTOR))
      if (thinks.length > 0 && isThinkOnlyRow(row, thinks)) {
        current.rows.push({ element: row, kind: 'think-only', toolName: null, isSearch: false })
      } else {
        // 正文回答所在行：只藏 think 披露（可能多段），正文永不折叠。
        for (const think of thinks) {
          current.rows.push({ element: think, kind: 'think', toolName: null, isSearch: false })
        }
      }
    }
  }
  return works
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
  for (const row of work.rows) (row.element as HTMLElement).style.display = 'none'
}

export function applyExpand(work: TurnWork): void {
  for (const row of work.rows) (row.element as HTMLElement).style.display = ''
}

export function findFoldBar(flow: Element, turn: number): Element | null {
  return flow.querySelector(`[${FOLD_BAR_ATTR}="${turn}"]`)
}

export function removeFoldBar(flow: Element, turn: number): void {
  findFoldBar(flow, turn)?.remove()
}

/** Insert the bar before the turn's first work target; replace an existing bar in place. */
export function insertFoldBar(flow: Element, work: TurnWork, bar: Element): void {
  if (work.firstTarget === null) return
  const existing = findFoldBar(flow, work.turn)
  if (existing !== null) {
    existing.replaceWith(bar)
    return
  }
  work.firstTarget.before(bar)
}

export interface FoldDom {
  scan(): TurnWork[]
  applyFold(work: TurnWork): void
  applyExpand(work: TurnWork): void
  insertBar(work: TurnWork, expanded: boolean): void
  barExists(turn: number): boolean
  removeBar(turn: number): void
}

export interface FoldDomDeps {
  t: (key: string) => string
  makeLabel(turn: number, expanded: boolean): string
}

/** DOM facade bound to one Document; the flow element is located live per call. */
export function createFoldDom(root: Document, deps: FoldDomDeps): FoldDom {
  const flow = (): Element | null => {
    const all = Array.from(root.querySelectorAll(FLOW_SELECTOR))
    // 优先可见的会话流（offsetParent 非空）；jsdom 无布局时退化为第一个。
    for (const candidate of all) {
      if ((candidate as HTMLElement).offsetParent !== null) return candidate
    }
    return all[0] ?? null
  }
  return {
    scan() {
      const f = flow()
      return f === null ? [] : scanFlow(f)
    },
    applyFold,
    applyExpand,
    insertBar(work, expanded) {
      const f = flow()
      if (f === null || work.turn < 0 || work.rows.length === 0) return
      const bar = buildBar(work, expanded, deps)
      insertFoldBar(f, work, bar)
    },
    barExists(turn) {
      const f = flow()
      return f !== null && findFoldBar(f, turn) !== null
    },
    removeBar(turn) {
      const f = flow()
      if (f !== null) removeFoldBar(f, turn)
    },
  }
}

function buildBar(work: TurnWork, expanded: boolean, deps: FoldDomDeps): HTMLButtonElement {
  const stats = collectStats(work.rows)
  return buildFoldBar({
    turn: work.turn,
    text: foldBarText(stats, deps.t),
    expanded,
    label: deps.makeLabel(work.turn, expanded),
  })
}
