/**
 * 会话窗口策略：纯函数，便于单测（不接触 DOM 与 cordis）。
 *
 * 设计见 docs/dsh-local-perf-patches.md 第九节：用户焦点永远在最新节点，
 * 因此①接近顶部时自动续页；②停在底部空闲后回收窗口。
 */

/** 滚动容器度量。 */
export interface ViewportMetrics {
  scrollTop: number
  clientHeight: number
  scrollHeight: number
}

/** 会话窗口状态。 */
export interface WindowState {
  /** 还有更早历史未加载（会话快照的 hasMore）。 */
  hasMore: boolean
  /** 正在加载更早分页（官方按钮 disabled 或本插件在途）。 */
  loading: boolean
}

/** 续页触发阈值：屏数 × 视口高，且不低于 200px（避免极小视口抖动触发）。 */
export function loadThresholdPx(clientHeight: number, triggerScreens: number): number {
  return Math.max(200, Math.max(0, clientHeight) * Math.max(1, triggerScreens))
}

/**
 * 是否应触发自动续页。
 *
 * 两个必须的否决条件（都是实测踩出来的）：
 * ① **容器不可见/未布局**（会话被切到后台、`display:none`）时度量恒为 `0/0/0`，
 *    而 `scrollTop(0) <= 阈值` 恒真 ⇒ 会在后台无意义地反复续页（实测 45 秒 27 次、
 *    已加载行数 42→86）；
 * ② **已经贴底** ⇒ 最新内容就在眼前，没有续页必要。短会话贴底时 `scrollTop` 也接近 0，
 *    只看 `scrollTop` 会把它误判成"用户在顶部"。判断"是否在顶部"必须先排除"在底部"。
 */
export function shouldLoadOlder(
  metrics: ViewportMetrics,
  state: WindowState,
  triggerScreens: number,
): boolean {
  if (!state.hasMore || state.loading) return false
  if (metrics.clientHeight <= 0 || metrics.scrollHeight <= 0) return false
  if (atBottom(metrics)) return false
  return metrics.scrollTop <= loadThresholdPx(metrics.clientHeight, triggerScreens)
}

/** 是否处于（接近）底部：回收的前提，避免在用户阅读中途抽走内容。 */
export function atBottom(metrics: ViewportMetrics, slackPx = 48): boolean {
  return metrics.scrollHeight - metrics.scrollTop - metrics.clientHeight <= slackPx
}

/** 已加载内容是否值得回收（默认至少 3 屏，否则回收没有收益还有抖动风险）。 */
export function worthRecycling(metrics: ViewportMetrics, minScreens = 3): boolean {
  return metrics.scrollHeight >= Math.max(1, minScreens) * Math.max(1, metrics.clientHeight)
}

export interface RecycleInput {
  /** 距上次滚动/交互的毫秒数。 */
  idleMs: number
  delayMs: number
  metrics: ViewportMetrics
  /** 页面上存在非折叠文本选区（用户正在选择/复制）→ 不回收。 */
  hasSelection: boolean
  /** 会话正在跑（AI 输出中）→ 不回收。 */
  running: boolean
  minScreens?: number
}

/** 是否应触发窗口回收。 */
export function shouldRecycle(input: RecycleInput): boolean {
  if (input.idleMs < input.delayMs) return false
  if (input.hasSelection || input.running) return false
  if (!atBottom(input.metrics)) return false
  return worthRecycling(input.metrics, input.minScreens ?? 3)
}
