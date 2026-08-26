import type { FoldDom, TurnWork } from './fold-dom.js'

export type TurnFoldState = 'folded' | 'expanded'

export interface FoldEngineConfig {
  /** Live-read: whether auto-folding is enabled right now. */
  autoFold(): boolean
  /** Whether the user manually expanded this turn (persisted memory). */
  isRememberedExpanded(turn: number): boolean
}

/**
 * Per-turn fold state machine. Pure decisions over the FoldDom facade: every
 * DOM side effect goes through the injected facade, so tests use a fake.
 * Reconcile re-applies the current state idempotently — React re-renders that
 * wipe the bar or inline styles heal on the next mutation cycle.
 */
export class FoldEngine {
  private readonly states = new Map<number, TurnFoldState>()
  private readonly works = new Map<number, TurnWork>()

  constructor(
    private readonly dom: FoldDom,
    private readonly config: FoldEngineConfig,
  ) {}

  stateOf(turn: number): TurnFoldState | undefined {
    return this.states.get(turn)
  }

  handleTurnCompleted(work: TurnWork): void {
    if (work.turn < 0 || work.rows.length === 0) return
    this.works.set(work.turn, work)
    if (!this.config.autoFold()) return
    if (this.config.isRememberedExpanded(work.turn)) {
      this.states.set(work.turn, 'expanded')
      this.expand(work)
    } else {
      this.states.set(work.turn, 'folded')
      this.fold(work)
    }
  }

  toggle(turn: number): void {
    const work = this.works.get(turn)
    if (work === undefined) return
    const state = this.states.get(turn) ?? 'folded'
    if (state === 'folded') {
      this.states.set(turn, 'expanded')
      this.expand(work)
    } else {
      this.states.set(turn, 'folded')
      this.fold(work)
    }
  }

  /** Idempotent re-apply of every managed turn (heals React-wiped DOM). */
  reconcile(works: TurnWork[]): void {
    for (const work of works) this.works.set(work.turn, work)
    for (const [turn, state] of this.states) {
      const work = this.works.get(turn)
      if (work === undefined) continue
      if (state === 'folded') this.fold(work)
      else this.expand(work)
    }
  }

  /**
   * Lightweight self-heal: re-apply ONLY managed turns whose DOM no longer
   * matches their state (React wiped a bar or inline style). No full flow
   * scan, no re-classification of history rows — new turns are discovered by
   * the incremental tail path, never here.
   */
  reconcileManaged(): void {
    for (const [turn, state] of this.states) {
      const work = this.works.get(turn)
      if (work === undefined) continue
      const folded = state === 'folded'
      if (this.dom.stateMatches(work, folded)) continue
      if (folded) this.fold(work)
      else this.expand(work)
    }
  }

  /** Expand everything and drop all state (master switch off). */
  expandAll(works: TurnWork[]): void {
    for (const work of works) {
      this.states.delete(work.turn)
      this.dom.applyExpand(work)
      this.dom.removeBar(work)
    }
  }

  reset(): void {
    this.states.clear()
    this.works.clear()
  }

  private fold(work: TurnWork): void {
    this.dom.applyFold(work)
    this.dom.insertBar(work, false)
  }

  private expand(work: TurnWork): void {
    this.dom.applyExpand(work)
    this.dom.insertBar(work, true)
  }
}
