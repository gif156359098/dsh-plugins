import { createRoot, type Root } from 'react-dom/client'
import { TimelineRail } from './TimelineRail.js'
import { createTimelineController, type RailState } from './timeline-controller.js'
import { createTimelineDom, type TimelineDom } from './timeline-dom.js'
import { parseTimelineSettings } from './settings.js'
import type { ConversationNodeLike } from './timeline-model.js'

/** loadOlder 补页循环上限（防死循环）。 */
const LOAD_OLDER_MAX = 10

/** 会话快照结构子集（防御式读取）。 */
export interface SnapshotLike {
  nodes: readonly ConversationNodeLike[]
  chat?: { nodes?: { get(key: string): { anchorSeq: number } | undefined } }
}

export interface TimelineWiringDeps {
  root: Document
  settingsScope: {
    getSnapshot(): { value?: unknown }
    subscribe(listener: () => void): () => void
  }
  t: (key: string, params?: Record<string, unknown>) => string
  sessionId(): string | undefined
  subscribeSessions(listener: () => void): () => void
  snapshot(): SnapshotLike | undefined
  subscribeSnapshot(listener: () => void): () => void
  loadOlder(): Promise<void>
}

export interface TimelineWiring {
  start(): void
  dispose(): void
}

/**
 * 组装 rail 全链路：会话/快照/设置订阅 + DOM 观察 + 滚动 rAF + 跳转补页，
 * 挂载 React 子树到官方会话主体容器（层级结构性正确：frame 内 z-index
 * 1/10 < overlayLayer 20，全局面板天然盖住 rail）。
 */
export function createTimelineWiring(deps: TimelineWiringDeps): TimelineWiring {
  const dom: TimelineDom = createTimelineDom(deps.root)
  let root: Root | null = null
  let mountPoint: HTMLElement | null = null
  let observer: MutationObserver | null = null
  let scrollport: HTMLElement | null = null
  let raf = 0
  let started = false
  let disposed = false
  let settings = parseTimelineSettings(deps.settingsScope.getSnapshot().value)
  let offSessions: (() => void) | null = null
  let offSettings: (() => void) | null = null
  let offSnapshot: (() => void) | null = null

  /** key（data-chat-flow-key）→ anchorSeq（快照 chat 视图节点）。 */
  const resolveSeq = (key: string): number | null => {
    try {
      return deps.snapshot()?.chat?.nodes?.get(key)?.anchorSeq ?? null
    } catch {
      return null
    }
  }
  // 注意：controller 初始化会立即 read()（触达 scrollport/settings/resolveSeq），
  // 故上述声明必须先于 createController()，否则 TDZ 抛错。
  let controller = createController()

  function createController() {
    return createTimelineController({
      resolveNodes: () => deps.snapshot()?.nodes ?? [],
      resolveRows: () => dom.collectRows(resolveSeq),
      resolveScroll: () => ({
        scrollTop: scrollport?.scrollTop ?? 0,
        viewportHeight: scrollport?.clientHeight ?? window.innerHeight,
      }),
      getSide: () => settings.side,
    })
  }

  const render = (state: RailState): void => {
    if (root === null || mountPoint === null) return
    root.render(
      <TimelineRail
        entries={state.entries}
        tops={state.tops}
        currentSeq={state.currentSeq}
        viewportHeight={state.viewportHeight}
        side={state.side}
        hidden={state.hidden}
        t={deps.t}
        onJump={jumpTo}
      />,
    )
  }

  const refresh = (): void => {
    if (raf !== 0) return
    raf = requestAnimationFrame(() => {
      raf = 0
      if (disposed || !started) return
      controller.refresh()
      render(controller.getSnapshot())
    })
  }

  const teardownRail = (): void => {
    if (observer !== null) {
      observer.disconnect()
      observer = null
    }
    // 成对移除滚动监听（refresh 为稳定引用），防止 disable/会话切换后泄漏
    if (scrollport !== null) scrollport.removeEventListener('scroll', refresh)
    if (root !== null) {
      root.unmount()
      root = null
    }
    dom.unmountHost()
    mountPoint = null
    scrollport = null
  }

  const mountRail = (): void => {
    if (!settings.enabled) return
    const loc = dom.locate()
    if (loc === null) return
    mountPoint = dom.mountHost()
    if (mountPoint === null) return
    scrollport = loc.scrollport
    root = createRoot(mountPoint)
    observer = new MutationObserver(refresh)
    observer.observe(loc.flow, { childList: true, subtree: false })
    scrollport.addEventListener('scroll', refresh, { passive: true })
    controller = createController()
    render(controller.getSnapshot())
  }

  const jumpTo = (seq: number): void => {
    void (async () => {
      // 补页：目标行尚未渲染（更早历史未加载）时循环 loadOlder。
      for (let i = 0; ; i++) {
        const rows = dom.collectRows(resolveSeq)
        const target = rows.find((r) => r.seq === seq)
        if (target !== undefined) {
          const smooth = !dom.prefersReducedMotion()
          dom.scrollToTop(target.element.offsetTop, smooth)
          return
        }
        if (i >= LOAD_OLDER_MAX) return
        const before = deps.snapshot()?.nodes.length ?? 0
        try {
          await deps.loadOlder()
        } catch {
          return
        }
        const after = deps.snapshot()?.nodes.length ?? 0
        if (after <= before) return // 无进展：停止
      }
    })()
  }

  const refreshSettings = (): void => {
    const next = parseTimelineSettings(deps.settingsScope.getSnapshot().value)
    const wasEnabled = settings.enabled
    settings = next
    if (!next.enabled) {
      teardownRail()
      return
    }
    if (!wasEnabled) {
      mountRail()
      return
    }
    controller.refresh()
    render(controller.getSnapshot())
  }

  const resetForSession = (): void => {
    // 会话切换：快照订阅绑定的是订阅时刻的会话（index.ts 按 current 取
    // session），旧订阅会随会话切换失效/泄漏——先退订再对当前会话重订，
    // 否则新会话的流式更新不再触发 refresh。
    offSnapshot?.()
    offSnapshot = deps.subscribeSnapshot(refresh)
    teardownRail()
    controller = createController()
    mountRail()
  }

  return {
    start() {
      if (started) return
      started = true
      // 会话切换：重置 rail（换挂载点/清状态/重建控制器）。
      offSessions = deps.subscribeSessions(resetForSession)
      // 设置变化：side 实时生效；enabled=false 卸载 rail。
      offSettings = deps.settingsScope.subscribe(refreshSettings)
      // 快照变化（新消息/补页）：rAF 节流刷新 rail。
      offSnapshot = deps.subscribeSnapshot(refresh)
      mountRail()
    },
    dispose() {
      if (disposed) return
      disposed = true
      started = false
      offSessions?.()
      offSessions = null
      offSettings?.()
      offSettings = null
      offSnapshot?.()
      offSnapshot = null
      teardownRail()
    },
  }
}
