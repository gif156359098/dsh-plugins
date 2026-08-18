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

/** True when an assistant-step row carries only a think disclosure (no prose). */
export function isThinkOnlyRow(row: Element): boolean {
  const think = row.querySelector(THINK_SELECTOR)
  if (think === null) return false
  const clone = row.cloneNode(true) as Element
  clone.querySelector(THINK_SELECTOR)?.remove()
  return (clone.textContent ?? '').trim() === ''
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
      const turn = readTurnNumber(row)
      if (current !== null && turn !== null) {
        current.turn = turn
        current.tailRow = row
        current.firstTarget = current.rows[0]?.element ?? null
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
      const think = row.querySelector(THINK_SELECTOR)
      if (think !== null && isThinkOnlyRow(row)) {
        current.rows.push({ element: row, kind: 'think-only', toolName: null, isSearch: false })
      } else if (think !== null) {
        // 正文回答所在行：只藏 think 披露，正文永不折叠。
        current.rows.push({ element: think, kind: 'think', toolName: null, isSearch: false })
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
  const flow = (): Element | null => root.querySelector(FLOW_SELECTOR)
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
