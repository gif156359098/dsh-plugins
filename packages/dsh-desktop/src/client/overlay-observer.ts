// shell.overlay 沉浸联动——过渡期自包含实现（核心未发版的兜底）。
//
// 背景：设计（docs/superpowers/specs/2026-08-17-overlay-immersive-window-controls-design.md）
// 是三层链路：插件在 shell.overlay 条目声明 immersive → 核心（deepseek-harness
// dsh-client-ui-slots 白名单透传 + dsh-client-ui-layout 聚合）→ 壳桥
// window.__dshDesktop.setOverlay → 标题栏 CSS 隐藏窗口按钮。但核心改动只以 PR-ready
// 文档交付（docs/superpowers/patches/2026-08-17-overlay-immersive-core-change.md），
// 从未合并发版：rc.7 运行时 register() 白名单只有 key/id/order/label/priority，
// immersive 在注册时被丢弃；dsh-client-ui-layout 也没有聚合 effect（已核实运行时
// bundle）。因此"声明式"路径在任何已发布 DSH 上都不通，且不能依赖其它插件配合
// （发布后用户可能安装第三方插件）。
//
// 本模块在 dsh-desktop 内自包含实现同语义（DOM 探测路线，替代核心聚合）：
//   - 观察壳渲染层容器 [data-shell-overlay]（rc.7 dsh-client-ui-layout AppFrame 的
//     overlayLayer，稳定属性，与样式哈希类名无关）；
//   - 层内存在"铺满视口（≥90%）"的条目（或其子孙中的全屏元素，如 modal mask）即
//     视为沉浸打开，经壳桥 setOverlay(true) 通知壳隐藏窗口按钮；条目卸载/消失即
//     setOverlay(false)。
// 几何判定依据：已知沉浸页根元素均为 position:fixed; inset:0（usage-stats
// .ust-dashboard、dsh-desktop .dsd-overlay），悬浮小部件（未来第三方角标类）不覆盖
// 视口 → 不触发，与设计 §2"非沉浸条目不触发"语义一致。条目关闭时 React 卸载其 DOM
// （如 Dashboard 组件 open=false 渲染 null），层内无元素 → 按钮恢复。
//
// 兼容性：浏览器/无壳宿主下桥缺省（可选链 no-op）；壳桥 setOverlay 不存在（旧壳）
// 同样 no-op；骨架页/无槽位环境层不存在 → 恒 false。核心未来发版后本模块与核心
// 聚合并存（两者对沉浸条目计算同值，幂等）；届时可删本模块回归声明式（见设计 §9）。

/** rc.7 dsh-client-ui-layout 渲染 shell.overlay 条目的层容器属性（AppFrame overlayLayer）。 */
export const OVERLAY_LAYER_SELECTOR = '[data-shell-overlay]'

/** 视口覆盖率阈值：条目（或其全屏子孙）覆盖视口 ≥90% 视为沉浸。 */
export const COVER_RATIO = 0.9

/** 层内子孙扫描最大深度（条目根 → mask/全屏 wrapper 常见于 1-2 层，4 层足够）。 */
export const MAX_SCAN_DEPTH = 4

export interface OverlayObserverDeps {
  /** 视口尺寸提供者（真实装配用 window.innerWidth/innerHeight；测试注入桩）。 */
  viewport(): { width: number; height: number }
  /** 元素尺寸提供者（真实装配用 getBoundingClientRect；jsdom 无布局，测试注入桩）。 */
  measure(el: Element): { width: number; height: number }
  /** 壳桥推送（真实装配包装 window.__dshDesktop?.setOverlay；仅状态变化时调用）。 */
  setOverlay(open: boolean): void
}

/**
 * 扫描当前文档的沉浸状态（纯函数，可单测）：层不存在/为空/无全屏条目 → false。
 * 层内深度受限遍历：条目根或其子孙任一方块 ≥90% 视口即判定沉浸。
 */
export function scanOverlayOpen(doc: Document, deps: OverlayObserverDeps): boolean {
  const layer = doc.querySelector(OVERLAY_LAYER_SELECTOR)
  if (!layer) return false
  const { width: vw, height: vh } = deps.viewport()
  if (vw <= 0 || vh <= 0) return false
  const needW = vw * COVER_RATIO
  const needH = vh * COVER_RATIO
  const covers = (el: Element): boolean => {
    const r = deps.measure(el)
    return r.width >= needW && r.height >= needH
  }
  let frontier: Element[] = Array.from(layer.children).filter((n) => n.nodeType === 1)
  for (let depth = 0; depth < MAX_SCAN_DEPTH && frontier.length > 0; depth++) {
    const next: Element[] = []
    for (const el of frontier) {
      if (covers(el)) return true
      for (let i = 0; i < el.children.length; i++) next.push(el.children[i])
    }
    frontier = next
  }
  return false
}

/**
 * 挂载沉浸状态观察（返回 dispose）：
 *  1) 文档级 childList 观察：捕获层容器出现/被替换（AppFrame 挂载、layout 插件 HMR）；
 *  2) 层内观察（出现后挂载）：条目挂载/卸载与 class/style 变化（display 切换等）；
 *  3) 每次变化重扫，状态变化时经 deps.setOverlay 推送（避免重复写文档属性）。
 * 层不存在（骨架页/无槽位环境）时恒推 false，不报错。
 */
export function watchOverlay(doc: Document | undefined, deps: OverlayObserverDeps): () => void {
  if (typeof doc === 'undefined') return () => {}
  let last: boolean | null = null
  let layerObserver: MutationObserver | null = null
  let rafId = 0
  let dirty = false

  // 实际扫描（rAF 回调内执行）：状态变化才推送（避免重复写文档属性）。
  const scan = (): void => {
    dirty = false
    const open = scanOverlayOpen(doc, deps)
    if (open !== last) {
      last = open
      deps.setOverlay(open)
    }
  }
  // 节流（B1，2026-08-20）：跨微任务的多次 DOM 变化合并为每帧至多一次扫描——
  // AI 流式输出期间每次 token 渲染都触发 observer 回调，同步扫描会反复
  // getBoundingClientRect 强制 reflow；rAF 节流把开销降到与渲染帧对齐。
  const schedule = (): void => {
    if (dirty) return
    dirty = true
    rafId = requestAnimationFrame(() => {
      dirty = false
      scan()
    })
  }
  // 层容器出现/消失的轻量检测（querySelector 一次，无 reflow）：只管理层内
  // observer 的挂载/卸载；层不存在（骨架页/无槽位环境）时恒推 false。
  const syncLayer = (): void => {
    const layer = doc.querySelector(OVERLAY_LAYER_SELECTOR)
    if (layer !== null && layerObserver === null) {
      layerObserver = new MutationObserver(schedule)
      layerObserver.observe(layer, {
        childList: true,
        subtree: true,
        attributes: true,
        attributeFilter: ['class', 'style'],
      })
    } else if (layer === null && layerObserver !== null) {
      layerObserver.disconnect()
      layerObserver = null
    }
  }
  const onDocChange = (): void => {
    syncLayer()
    schedule()
  }
  const docObserver = new MutationObserver(onDocChange)
  docObserver.observe(doc, { childList: true, subtree: true })
  syncLayer()
  // 初始同步扫描一次（挂载即给出当前状态，与旧行为一致）；后续变化走 rAF 节流。
  scan()
  return () => {
    docObserver.disconnect()
    if (layerObserver !== null) {
      layerObserver.disconnect()
      layerObserver = null
    }
    if (rafId !== 0) cancelAnimationFrame(rafId)
  }
}
