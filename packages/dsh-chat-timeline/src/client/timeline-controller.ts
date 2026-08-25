import {
  extractTimeline,
  pickCurrentSeq,
  type ConversationNodeLike,
  type TimelineEntry,
} from './timeline-model.js'

export interface RailState {
  entries: readonly TimelineEntry[]
  /** 指示线偏移（px，相对滚动容器可视区顶部 = offsetTop − scrollTop）。 */
  tops: readonly { seq: number; top: number }[]
  currentSeq: number | null
  /** 滚动容器可视区高度（px，scrollport 实测而非 window），供指示线 clamp 使用。 */
  viewportHeight: number
  /** 用户消息少于 2 条时隐藏（官方行为）。 */
  hidden: boolean
  side: 'left' | 'right'
}

export interface TimelineControllerDeps {
  resolveNodes(): readonly ConversationNodeLike[]
  resolveRows(): { seq: number; element: HTMLElement }[]
  resolveScroll(): { scrollTop: number; viewportHeight: number }
  getSide(): 'left' | 'right'
}

export interface TimelineController {
  getSnapshot(): RailState
  subscribe(listener: () => void): () => void
  refresh(): void
}

/**
 * 状态派生控制器：每次 refresh 重读快照/DOM 行/滚动位置，产出 rail 渲染状态。
 * 纯逻辑、不碰 DOM 写入，可单测。rows 缺失的 seq（快照有、DOM 未渲染）
 * 不参与 tops——跳转由 wiring 走 loadOlder 补页。
 */
export function createTimelineController(deps: TimelineControllerDeps): TimelineController {
  const listeners = new Set<() => void>()
  let snapshot: RailState

  const read = (): RailState => {
    const entries = extractTimeline(deps.resolveNodes())
    const { scrollTop, viewportHeight } = deps.resolveScroll()
    const rowMap = new Map(deps.resolveRows().map((r) => [r.seq, r.element]))
    const tops: { seq: number; top: number }[] = []
    for (const e of entries) {
      const el = rowMap.get(e.seq)
      if (el === undefined) continue
      tops.push({ seq: e.seq, top: el.offsetTop - scrollTop })
    }
    return {
      entries,
      tops,
      viewportHeight,
      currentSeq: pickCurrentSeq(tops, scrollTop, viewportHeight),
      hidden: entries.length < 2,
      side: deps.getSide(),
    }
  }

  const publish = (): void => {
    for (const listener of listeners) listener()
  }

  snapshot = read()

  return {
    getSnapshot: () => snapshot,
    subscribe(listener) {
      listeners.add(listener)
      return () => {
        listeners.delete(listener)
      }
    },
    refresh() {
      snapshot = read()
      publish()
    },
  }
}
