import {
  extractTimeline,
  pickCurrentSeq,
  type ConversationNodeLike,
  type TimelineEntry,
} from './timeline-model.js'

export interface RailState {
  entries: readonly TimelineEntry[]
  currentSeq: number | null
  /** 用户消息少于 2 条时隐藏（官方行为）。 */
  hidden: boolean
  side: 'left' | 'right'
}

export interface TimelineControllerDeps {
  resolveNodes(): readonly ConversationNodeLike[]
  resolveRows(): { seq: number; element: HTMLElement }[]
  /** scrollportTop：滚动容器 getBoundingClientRect().top（视口坐标，随外层滚动变化）。 */
  resolveScroll(): { viewportHeight: number; scrollportTop: number; scrollTop?: number }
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
 * 不参与 currentSeq——跳转由 wiring 走 loadOlder 补页。
 *
 * 性能设计（长会话 + 流式输出场景）：
 * - entries 按输入节点引用缓存：投影值引用稳定（store 缓存）时 entries 引用
 *   不变 → React memo 可跳过整轨重渲染；
 * - currentSeq 用 scrollTop 门控：滚动量未变（典型流式刷新）时跳过全部
 *   getBoundingClientRect（强制 layout 是最贵路径）。
 */
export function createTimelineController(deps: TimelineControllerDeps): TimelineController {
  const listeners = new Set<() => void>()
  let snapshot: RailState
  let lastNodes: readonly ConversationNodeLike[] | null = null
  let lastEntries: readonly TimelineEntry[] | null = null
  let lastScrollTop: number | null = null
  let lastViewportHeight = 0
  let lastCurrentSeq: number | null = null

  const read = (): RailState => {
    const nodes = deps.resolveNodes()
    const entries =
      nodes === lastNodes && lastEntries !== null ? lastEntries : extractAndCache(nodes)
    const { viewportHeight, scrollportTop, scrollTop = -1 } = deps.resolveScroll()
    const rowMap = new Map(deps.resolveRows().map((r) => [r.seq, r.element]))
    let currentSeq = lastCurrentSeq
    if (
      entries !== lastEntries ||
      scrollTop !== lastScrollTop ||
      viewportHeight !== lastViewportHeight
    ) {
      // 门控通过：条目集/滚动量/可视区变化才重算阅读位置（每行一次 layout）
      const centers: { seq: number; center: number }[] = []
      for (const e of entries) {
        const el = rowMap.get(e.seq)
        if (el === undefined) continue
        const rect = el.getBoundingClientRect()
        centers.push({ seq: e.seq, center: rect.top - scrollportTop + rect.height / 2 })
      }
      currentSeq = pickCurrentSeq(centers, viewportHeight)
      lastScrollTop = scrollTop
      lastViewportHeight = viewportHeight
      lastCurrentSeq = currentSeq
    }
    return {
      entries,
      currentSeq,
      hidden: entries.length < 2,
      side: deps.getSide(),
    }
  }

  function extractAndCache(nodes: readonly ConversationNodeLike[]): readonly TimelineEntry[] {
    lastNodes = nodes
    lastEntries = extractTimeline(nodes)
    return lastEntries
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
