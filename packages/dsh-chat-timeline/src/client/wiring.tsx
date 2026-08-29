import { createRoot, type Root } from 'react-dom/client'
import { TimelineRail } from './TimelineRail.js'
import { createTimelineController, type RailState } from './timeline-controller.js'
import { createTimelineDom, type TimelineDom } from './timeline-dom.js'
import { parseTimelineSettings } from './settings.js'
import type { ConversationNodeLike } from './timeline-model.js'

/** loadOlder 补页循环上限（防死循环；参考项目同款 120 次量级，覆盖长会话多页）。 */
const LOAD_OLDER_MAX = 60
/** rail 距聊天区边缘的间距（px）：右侧时右缘贴 rect.right 内侧 12px，
    左侧时左缘贴 rect.left 内侧 12px（对称镜像，参考官方 ScrollNav 的
    right:12px）。 */
const EDGE_GAP = 12
/** rail 距视口边缘的最小距离（px，避让过窄容器）。 */
const EDGE_MIN = 8
/** rail 高度上限（px，官网 ScrollNav 固定 300px；小视口时收缩）。 */
const RAIL_MAX_HEIGHT = 300
/** 补页中等待官方 loadOlder 完成的重试间隔（ms）。 */
const LOADING_RETRY_MS = 50
/** 挂载看护轮询间隔（ms）：start 时 ChatView 可能尚未渲染（locate 失败 →
    mountRail 静默放弃），此后 flow 出现由轮询补挂载；已挂载时兼作布局兜底
    轮询（原 mountRail 内 2s 兜底）。 */
const WATCH_INTERVAL_MS = 500

/** 会话快照结构子集（防御式读取）。 */
export interface SnapshotLike {
  nodes: readonly ConversationNodeLike[]
  chat?: { nodes?: { get(key: string): { anchorSeq: number } | undefined } }
  /** 官方分页标志：是否还有更早历史 / 正在加载更早历史。 */
  hasMore?: boolean
  loadingOlder?: boolean
}

/** host 会话投影读取面（全会话用户消息索引，含未加载历史）。 */
export interface ProjectionFace {
  getSnapshot(): unknown
  subscribe(listener: () => void): () => void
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
  /** 可选：host 会话投影（缺席时回退快照节点，功能不受影响）。 */
  projection?: ProjectionFace
}

export interface TimelineWiring {
  start(): void
  dispose(): void
}

/**
 * 组装 rail 全链路：会话/快照/设置订阅 + DOM 观察 + 滚动 rAF + 跳转补页，
 * 挂载 React 子树到对话输出容器（[data-chat-flow]，见 timeline-dom）——
 * 挂载点 fixed 悬浮于视口（containing block = 视口），位置按官方滚动容器
 * rect 实时测量；rail z-index 8/panel 10 < overlayLayer 20，全局面板天然
 * 盖住 rail。官方切换「对话/轨迹/记忆」view 时 ChatView 整体卸载，挂载点
 * 随 flow 消失 → rail 自动隐藏，切回后由看护轮询重建。
 */
export function createTimelineWiring(deps: TimelineWiringDeps): TimelineWiring {
  const dom: TimelineDom = createTimelineDom(deps.root)
  let root: Root | null = null
  let mountPoint: HTMLElement | null = null
  let observer: MutationObserver | null = null
  let ro: ResizeObserver | null = null
  /** 挂载看护 + 布局兜底轮询句柄（start 级创建，dispose 清理）。 */
  let interval: number | null = null
  let scrollport: HTMLElement | null = null
  let raf = 0
  let started = false
  let disposed = false
  let settings = parseTimelineSettings(deps.settingsScope.getSnapshot().value)
  let offSessions: (() => void) | null = null
  let offSettings: (() => void) | null = null
  let offSnapshot: (() => void) | null = null
  let offProjection: (() => void) | null = null
  /** 会话代际：resetForSession 时自增，jumpTo 异步循环用它检测会话切换。 */
  let sessionGen = 0
  /** 投影 messages 引用缓存：store 引用稳定（未变化时同一数组），entries 源
      复用映射结果，避免流式期间每帧 O(n) map 新对象。 */
  let lastProjectionRef: unknown = null
  let lastProjectionNodes: readonly ConversationNodeLike[] | null = null

  /** 快照 chat 节点映射（一次解析供整轮 collectRows 复用，避免每行走完整快照链）。 */
  const seqOf = (): { get(key: string): { anchorSeq: number } | undefined } | null =>
    deps.snapshot()?.chat?.nodes ?? null

  /**
   * 时间线节点源：host 会话投影（全会话用户消息索引）优先——被官方分页
   * 收起/未加载的更早历史也在其中，timeline 全历史可见；投影缺席或为空
   * 时回退已加载的快照节点（功能降级但不失效）。
   */
  const resolveNodes = (): readonly ConversationNodeLike[] => {
    const projected = deps.projection?.getSnapshot() as
      { messages?: readonly { seq: number; time: number; text: string }[] } | undefined
    const messages = projected?.messages
    if (messages !== undefined && messages.length > 0) {
      if (messages === lastProjectionRef && lastProjectionNodes !== null) {
        return lastProjectionNodes
      }
      // 投影条目（日志 seq 坐标系）映射为节点形状：extractTimeline 直接消费
      lastProjectionRef = messages
      lastProjectionNodes = messages.map((m) => ({
        kind: 'user',
        seq: m.seq,
        time: m.time,
        content: m.text.length > 0 ? [{ type: 'text', text: m.text }] : [],
      }))
      return lastProjectionNodes
    }
    return deps.snapshot()?.nodes ?? []
  }
  // 注意：controller 初始化会立即 read()（触达 scrollport/settings/resolveSeq），
  // 故上述声明必须先于 createController()，否则 TDZ 抛错。
  let controller = createController()

  function createController() {
    return createTimelineController({
      resolveNodes,
      resolveRows: () => dom.collectRows(seqOf()),
      resolveScroll: () => ({
        // scrollport 为官方滚动容器（column-host 外层或 ChatView.scroll），
        // clientHeight 才是真实可视区高度；scrollportTop 用于行坐标换算；
        // scrollTop 供 controller 门控阅读位置重算（未滚动时跳过 rect）。
        viewportHeight: scrollport?.clientHeight ?? window.innerHeight,
        scrollportTop: scrollport?.getBoundingClientRect().top ?? 0,
        scrollTop: scrollport?.scrollTop,
      }),
      getSide: () => settings.side,
    })
  }

  /**
   * 测量官方滚动容器 rect，把挂载点（fixed）摆到聊天区边缘：
   * 高度 = min(官网 300px, 可视区高度)，垂直居中；水平方向右侧时右缘贴
   * rect.right 内侧（window.innerWidth − rect.right + EDGE_GAP），左侧时
   * 左缘贴 rect.left 内侧（rect.left + EDGE_GAP）——两种都落在聊天区
   * 内部边缘，不会跑到侧边栏/工作台区域（参考官方 ScrollNav）。
   */
  const measureRect = (): void => {
    if (mountPoint === null || scrollport === null) return
    const mp = mountPoint
    const rect = scrollport.getBoundingClientRect()
    if (rect.width === 0 && rect.height === 0) return
    const height = Math.min(RAIL_MAX_HEIGHT, Math.max(0, rect.height))
    const top = rect.top + (rect.height - height) / 2
    // 值比较后再写：相同值不触碰 style（避免无谓的 style recalc）
    const setStyle = (prop: 'top' | 'height' | 'left' | 'right', value: string): void => {
      if (mp.style[prop] !== value) mp.style[prop] = value
    }
    setStyle('top', Math.round(top) + 'px')
    setStyle('height', Math.round(height) + 'px')
    if (settings.side === 'left') {
      setStyle('left', Math.max(EDGE_MIN, Math.round(rect.left + EDGE_GAP)) + 'px')
      setStyle('right', '')
    } else {
      setStyle(
        'right',
        Math.max(EDGE_MIN, Math.round(window.innerWidth - rect.right + EDGE_GAP)) + 'px',
      )
      setStyle('left', '')
    }
  }

  const render = (state: RailState): void => {
    if (root === null || mountPoint === null) return
    root.render(
      <TimelineRail
        entries={state.entries}
        currentSeq={state.currentSeq}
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
      // 已卸载（enabled=false / 会话切换中）：跳过全量 read()，订阅保留待恢复
      if (root === null || mountPoint === null) return
      // 挂载点已脱离文档（官方切换「对话/轨迹/记忆」view 卸载 ChatView）：
      // 跳过渲染（避免写 detached 树），等看护轮询拆除并重建
      if (!mountPoint.isConnected) return
      controller.refresh()
      measureRect()
      render(controller.getSnapshot())
    })
  }

  const teardownRail = (): void => {
    if (observer !== null) {
      observer.disconnect()
      observer = null
    }
    if (ro !== null) {
      ro.disconnect()
      ro = null
    }
    // 注意：interval（挂载看护 + 布局兜底轮询）属 start 级，teardown 期间
    // 保留运行（enabled=false 时看护跳过挂载；会话切换后由 mountRail/看护
    // 恢复），只在 dispose 时清理。
    // 成对移除滚动监听（refresh 为稳定引用），防止 disable/会话切换后泄漏
    if (scrollport !== null) {
      scrollport.removeEventListener('scroll', refresh)
      scrollport = null
    }
    window.removeEventListener('resize', refresh)
    if (root !== null) {
      root.unmount()
      root = null
    }
    dom.unmountHost()
    mountPoint = null
  }

  const mountRail = (): void => {
    if (!settings.enabled) return
    // 幂等守卫：看护轮询/refreshSettings/resetForSession 都可能触发挂载，
    // 已挂载时直接跳过（防重复 createRoot）。
    if (root !== null) return
    const loc = dom.locate()
    if (loc === null) return
    mountPoint = dom.mountHost()
    if (mountPoint === null) return
    scrollport = loc.scrollport
    root = createRoot(mountPoint)
    observer = new MutationObserver(refresh)
    observer.observe(loc.flow, { childList: true, subtree: false })
    scrollport.addEventListener('scroll', refresh, { passive: true })
    // 可视区尺寸/布局变化（窗口 resize）时刷新指示线与 rail 位置
    window.addEventListener('resize', refresh)
    // scrollport 尺寸/位置变化（侧栏折叠、右侧工作台开合）→ 重算 rail 位置
    if (typeof ResizeObserver !== 'undefined') {
      ro = new ResizeObserver(measureRect)
      ro.observe(scrollport)
    }
    controller = createController()
    measureRect()
    render(controller.getSnapshot())
  }

  const jumpTo = (seq: number): void => {
    const gen = sessionGen
    void (async () => {
      // 补页：目标行尚未渲染（更早历史未加载，或投影覆盖但 DOM 未加载）
      // 时循环 loadOlder，直到目标行出现或官方无更多历史。
      for (let i = 0; ; i++) {
        // 会话切换/销毁后放弃：避免幽灵补页打到新会话的 DOM 上
        if (disposed || gen !== sessionGen) return
        // 挂载点随 ChatView 卸载（切换「对话/轨迹/记忆」view）：放弃在途补页
        if (mountPoint === null || !mountPoint.isConnected) return
        const rows = dom.collectRows(seqOf())
        const target = rows.find((r) => r.seq === seq)
        if (target !== undefined) {
          const smooth = !dom.prefersReducedMotion()
          dom.scrollToRow(target.element, smooth)
          return
        }
        if (i >= LOAD_OLDER_MAX) return
        // 官方正在补页中：等待完成再重试，避免并发 loadOlder
        if (deps.snapshot()?.loadingOlder === true) {
          await new Promise((r) => setTimeout(r, LOADING_RETRY_MS))
          continue
        }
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
    measureRect()
    render(controller.getSnapshot())
  }

  const resetForSession = (): void => {
    // 会话切换：快照/投影订阅绑定的是订阅时刻的会话（index.ts 按 current
    // 取 session），旧订阅会随会话切换失效/泄漏——先退订再对当前会话重订，
    // 否则新会话的流式更新不再触发 refresh。代际自增使在途 jumpTo 补页放弃。
    sessionGen++
    offSnapshot?.()
    offSnapshot = deps.subscribeSnapshot(refresh)
    offProjection?.()
    offProjection = deps.projection?.subscribe(refresh) ?? null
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
      // 投影变化（host 推送全会话索引）：timeline 条目实时更新。
      offProjection = deps.projection?.subscribe(refresh) ?? null
      // 挂载看护：start 时 ChatView 可能尚未渲染（locate 失败 → mountRail
      // 静默放弃），flow 出现后由轮询补挂载；官方切换「对话/轨迹/记忆」
      // view 时 ChatView 整体卸载、挂载点随 flow 消失——轮询检测到挂载点
      // 脱离文档即拆除旧 root/观察器，flow 重现后重建 rail（切回对话自动
      // 恢复）；已挂载时兼作布局兜底轮询（兜住 ResizeObserver 未覆盖的
      // 布局漂移）。不随 teardownRail 停止——enabled=false 时看护跳过
      // 挂载，会话切换的 teardown 窗口也由它兜底。
      interval = window.setInterval(() => {
        if (disposed || !started) return
        if (root !== null && mountPoint !== null) {
          if (!mountPoint.isConnected) {
            // 挂载点已随 ChatView 卸载：拆除旧树与观察器（flow 若重现，
            // 下方分支立即重建；未重现则下轮再看）
            teardownRail()
            if (settings.enabled) mountRail()
            return
          }
          measureRect()
        } else if (settings.enabled) {
          mountRail()
        }
      }, WATCH_INTERVAL_MS)
      mountRail()
    },
    dispose() {
      if (disposed) return
      disposed = true
      started = false
      // 取消挂起的 rAF（回调内已有 disposed 检查，双保险）
      if (raf !== 0) {
        cancelAnimationFrame(raf)
        raf = 0
      }
      // 停止挂载看护轮询（与 teardownRail 解耦：teardown 期间轮询保留）
      if (interval !== null) {
        window.clearInterval(interval)
        interval = null
      }
      offSessions?.()
      offSessions = null
      offSettings?.()
      offSettings = null
      offSnapshot?.()
      offSnapshot = null
      offProjection?.()
      offProjection = null
      teardownRail()
    },
  }
}
