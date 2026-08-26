import { FOLD_BAR_ATTR } from './fold-bar.js'
import { buildTurnWork, flowAnchor, TURN_TAIL_ATTR, type FoldDom } from './fold-dom.js'
import type { FoldEngine } from './fold-engine.js'

export interface FoldControllerOptions {
  root: Document
  dom: FoldDom
  engine: FoldEngine
  isEnabled(): boolean
  rememberExpanded(turn: number, expanded: boolean): void
  /** 批量处理调度器；默认 rAF（不可用时 setTimeout 0）。测试注入 setTimeout 保证确定性。 */
  scheduleFlush?: (flush: () => void) => void
  /** 轻量自愈检查的最小间隔（毫秒）；测试可注入 0 使每次 flow 内 mutation 都自愈。 */
  fullCheckIntervalMs?: number
}

/**
 * 一批 mutation 中**被移除**的 flow 行达到该阈值视为结构性大变更（分页重放、
 * 整列表重建、React 替换行——移除即旧 Element 引用失效，必须全量重放重建引用）；
 * 日常流式追加只有新增行，远低于此。
 */
const STRUCTURAL_REMOVED_ROWS = 1
/** 增量路径之外的全量自愈检查最小间隔（React 偶发清掉 bar 时兜底恢复）。 */
const FULL_CHECK_INTERVAL = 2000

/**
 * Wires the MutationObserver, the click delegation and the engine together.
 *
 * Performance contract (长会话 / 流式输出不卡顿、不阻塞其它 UI)：
 * - Observer 仍覆盖全文档，但回调先做 O(1) 相关性过滤：变更不在 chat flow
 *   子树内（侧边栏、设置等其它 UI 的渲染）直接忽略，不再全量扫描。
 * - 回合完成按"新增节点里出现 turn-tail"增量构建该回合（buildTurnWork），
 *   只读 tail 前的少量行；流式输出每次 commit 不再重扫全部历史。
 * - 全量 scan 仅发生在：flow 挂载/替换、结构性大变更（**移除** ≥1 个 flow
 *   行，即 React 替换行/分页重放/清空重建——新增行走增量，不再触发全量）。
 * - 周期性自愈改为**轻量定向**：只对已受管回合做 O(1) 状态核对
 *   （bar/行 display 是否仍正确），坏一个修一个，不 scanFlow 不重扫历史。
 * - 多批 mutation 经调度器合并为一次处理（默认 rAF 帧对齐，避免每批
 *   microtask 都跑一遍处理循环）。
 * - bar 的增删查改走 firstTarget 前兄弟（O(1)），reconcile/expandAll 保持线性。
 */
export class FoldController {
  private observer: MutationObserver | null = null
  private clickHandler: ((event: MouseEvent) => void) | null = null
  private readonly seenTails = new Set<number>()
  private scheduled = false
  private pending: MutationRecord[] = []
  private currentFlow: Element | null = null
  private lastFullCheck = 0
  private readonly scheduleFlush: (flush: () => void) => void
  private readonly fullCheckIntervalMs: number

  constructor(private readonly opts: FoldControllerOptions) {
    this.scheduleFlush =
      opts.scheduleFlush ??
      ((flush) => {
        if (typeof requestAnimationFrame === 'function') requestAnimationFrame(flush)
        else setTimeout(flush, 0)
      })
    this.fullCheckIntervalMs = opts.fullCheckIntervalMs ?? FULL_CHECK_INTERVAL
  }

  start(): void {
    // 初始扫描（flow 已存在时全量重放一次；observer 挂载前的只读操作不触发回调）。
    this.handleMutations()
    this.observer = new MutationObserver((records) => this.schedule(records))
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
      if (before !== after && after !== undefined)
        this.opts.rememberExpanded(turn, after === 'expanded')
    }
    this.opts.root.addEventListener('click', this.clickHandler)
  }

  dispose(): void {
    this.observer?.disconnect()
    this.observer = null
    if (this.clickHandler !== null) this.opts.root.removeEventListener('click', this.clickHandler)
    this.clickHandler = null
    this.pending = []
  }

  private schedule(records: MutationRecord[]): void {
    // 先累积记录再排队：首次调用（scheduled=false）也必须保留这批 records。
    for (const r of records) this.pending.push(r)
    if (this.scheduled) return
    this.scheduled = true
    // 合并多批 mutation 为一次处理（默认 rAF 帧对齐，流式输出不再每批 microtask
    // 都跑处理循环）。
    this.scheduleFlush(() => {
      this.scheduled = false
      this.handleMutations()
    })
  }

  private handleMutations(): void {
    if (!this.opts.isEnabled()) return
    const records = this.pending
    this.pending = []
    const flow = this.opts.dom.locateFlow()
    // flow 挂载/替换（含 start 时首次定位）：以新 flow 为准全量同步。
    // 保留 seenTails/states：同一会话重新打开视图时已完成的回合继续受管。
    if (flow !== this.currentFlow) {
      this.currentFlow = flow
      if (flow === null) return
      this.fullSync()
      return
    }
    if (flow === null || records.length === 0) return

    // O(1) 相关性过滤：变更不在 flow 子树内（其它 UI 的 DOM 活动）→ 忽略。
    let touched = false
    for (const r of records) {
      if (r.target === flow || flow.contains(r.target)) {
        touched = true
        break
      }
    }
    if (!touched) return

    // 流被整体清空（切会话/未打开）：重置引擎；持久化记忆保留。
    if (flow.children.length === 0 && this.seenTails.size > 0) {
      this.resetTurns()
      return
    }

    // 增量：新增节点中出现 turn-tail → 只构建该回合（不重扫历史）。
    // 只对 turn-tail 行做子树查询：turn-tail 只存在于 kind='turn-tail' 的
    // flowItem 内，其它新增节点（含巨大的 assistant-step 行）不遍历，
    // 避免流式 commit 时对大行做 querySelector。
    for (const r of records) {
      for (const n of Array.from(r.addedNodes)) {
        if (!(n instanceof Element)) continue
        if (n.hasAttribute(TURN_TAIL_ATTR)) {
          this.handleTail(flow, n)
          continue
        }
        if (n.getAttribute('data-chat-flow-kind') === 'turn-tail') {
          const tail = n.querySelector('[' + TURN_TAIL_ATTR + ']')
          if (tail !== null) this.handleTail(flow, tail)
        }
      }
    }

    // 结构性大变更判据：**移除**的 flow 行 ≥ 阈值（React 替换行/分页重放/
    // 清空重建——移除即旧 Element 引用失效，必须全量重放重建引用）。
    // 新增行走增量路径，不再触发全量（旧实现按"增删合计 ≥3"判定，回合完成
    // 时 tool+step+tail 同批挂载即触发，导致每回合完成都全量重扫）。
    // 注意 removed 节点已脱离 flow，flow.contains(n) 恒为 false，改为检查
    // record 的 target 是否在 flow 内。
    let removedFlowRows = 0
    for (const r of records) {
      if (r.target !== flow && !flow.contains(r.target)) continue
      for (const n of Array.from(r.removedNodes)) {
        if (n instanceof Element && n.hasAttribute('data-chat-flow-kind')) removedFlowRows += 1
      }
    }
    if (removedFlowRows >= STRUCTURAL_REMOVED_ROWS) {
      this.fullSync()
      return
    }

    // 节流兜底：轻量定向自愈——只修复已受管回合中 bar/行样式被 React 清掉的
    // （stateMatches O(1) 核对，坏一个修一个），不 scanFlow 不重扫历史；
    // 新回合永远由上面的增量 tail 路径发现。
    const now = Date.now()
    if (now - this.lastFullCheck >= this.fullCheckIntervalMs) {
      this.lastFullCheck = now
      this.opts.engine.reconcileManaged()
    }
  }

  /** 新挂载的 turn-tail → 增量构建该回合并交给引擎（已见过的回合跳过）。 */
  private handleTail(flow: Element, tailEl: Element): void {
    // tailEl 可能是行内 data-turn-tail root（TurnTailNodeView），提升到 flow 直接子级。
    const tailRow = flowAnchor(flow, tailEl)
    const work = buildTurnWork(flow, tailRow)
    if (work === null || this.seenTails.has(work.turn)) return
    this.seenTails.add(work.turn)
    this.opts.engine.handleTurnCompleted(work)
  }

  /**
   * 全量同步：扫描整个 flow，把未见过的已完成回合按完成流程处理
   * （初始加载 / flow 重挂 / 分页重放时新回合的入口），再幂等重放
   * 已管理回合的状态（React 清掉 bar 或内联样式后自愈）。
   */
  private fullSync(): void {
    this.lastFullCheck = Date.now()
    const works = this.opts.dom.scan()
    for (const work of works) {
      if (work.tailRow !== null && !this.seenTails.has(work.turn)) {
        this.seenTails.add(work.turn)
        this.opts.engine.handleTurnCompleted(work)
      }
    }
    this.opts.engine.reconcile(works)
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
}
