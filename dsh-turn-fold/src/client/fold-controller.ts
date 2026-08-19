import { FOLD_BAR_ATTR } from './fold-bar.js'
import type { FoldDom, TurnWork } from './fold-dom.js'
import type { FoldEngine } from './fold-engine.js'

export interface FoldControllerOptions {
  root: Document
  dom: FoldDom
  engine: FoldEngine
  isEnabled(): boolean
  rememberExpanded(turn: number, expanded: boolean): void
}

/**
 * Wires the MutationObserver, the click delegation and the engine together.
 * Mutations are coalesced on a microtask; turn completion is detected by new
 * `data-turn-tail` rows, session switches by a full flow wipe.
 */
export class FoldController {
  private observer: MutationObserver | null = null
  private clickHandler: ((event: MouseEvent) => void) | null = null
  private readonly seenTails = new Set<number>()
  private scheduled = false

  constructor(private readonly opts: FoldControllerOptions) {}

  start(): void {
    this.handleMutations()
    this.observer = new MutationObserver(() => this.schedule())
    this.observer.observe(this.opts.root.body ?? this.opts.root, { childList: true, subtree: true })
    this.clickHandler = (event) => {
      if (!this.opts.isEnabled()) return
      const target = event.target
      if (!(target instanceof Element)) return
      const bar = target.closest('[' + FOLD_BAR_ATTR + ']')
      if (bar === null) return
      const raw = bar.getAttribute(FOLD_BAR_ATTR)
      if (raw === null) return
      const turn = Number(raw)
      if (!Number.isInteger(turn)) return
      const before = this.opts.engine.stateOf(turn)
      this.opts.engine.toggle(turn)
      const after = this.opts.engine.stateOf(turn)
      if (before !== after && after !== undefined) this.opts.rememberExpanded(turn, after === 'expanded')
    }
    this.opts.root.addEventListener('click', this.clickHandler)
  }

  dispose(): void {
    this.observer?.disconnect()
    this.observer = null
    if (this.clickHandler !== null) this.opts.root.removeEventListener('click', this.clickHandler)
    this.clickHandler = null
  }

  private schedule(): void {
    if (this.scheduled) return
    this.scheduled = true
    queueMicrotask(() => {
      this.scheduled = false
      this.handleMutations()
    })
  }

  private handleMutations(): void {
    if (!this.opts.isEnabled()) return
    const works = this.opts.dom.scan()
    // 流被整体清空（切会话/未打开）：重置引擎；持久化记忆保留。
    if (works.length === 0 && this.seenTails.size > 0) {
      this.resetTurns()
      return
    }
    for (const work of works) {
      if (work.tailRow !== null && !this.seenTails.has(work.turn)) {
        this.seenTails.add(work.turn)
        this.opts.engine.handleTurnCompleted(work)
      }
    }
    // 仅在折叠状态尚未落到 DOM（React 重渲染清掉 bar、分页清空重放等）时才 reconcile；
    // 全部一致时跳过，否则 insertBar 对既有 bar 的 replaceWith 会自触发 MutationObserver，
    // 形成"处理→替换→再处理"的微任务循环（真实浏览器与 jsdom 均如此）。
    const stale = works.some((work) => !this.isApplied(work))
    if (stale) this.opts.engine.reconcile(works)
  }

  /**
   * 重置当前会话的回合折叠状态（seenTails + 引擎 states/works）。会话切换时由
   * wiring 层通过 sessions 订阅主动调用，不依赖"空流可观测"时序；持久化的展开
   * 记忆保留，新会话按新 sessionId 重新咨询。
   * 先把当前 DOM 中仍受控的折叠全部还原（防御 React 复用旧节点时内联
   * display 残留导致"无状态但行仍隐藏"），再清空状态。
   */
  resetTurns(): void {
    this.opts.engine.expandAll(this.opts.dom.scan())
    this.seenTails.clear()
    this.opts.engine.reset()
  }

  /** 该回合的折叠状态是否已反映到 DOM（bar 在位 + 各行显隐正确）。 */
  private isApplied(work: TurnWork): boolean {
    const state = this.opts.engine.stateOf(work.turn)
    // 引擎不管理的回合无需重放。
    if (state === undefined) return true
    if (!this.opts.dom.barExists(work.turn)) return false
    for (const row of work.rows) {
      const el = row.element as HTMLElement
      if (state === 'folded' && el.style.display !== 'none') return false
      if (state === 'expanded' && el.style.display === 'none') return false
    }
    return true
  }
}
