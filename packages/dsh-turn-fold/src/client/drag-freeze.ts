/**
 * 拖拽尺寸手柄期间冻结会话正文的**重排**（配置开关 `dragFreeze`，默认关闭）。
 *
 * 背景（0.1.6-alpha.2 官方产物实测）：
 * - 官方手柄 `DragHandle` 自身**已 rAF 节流**（源码注释 "rAF-throttled dx reports"），
 *   所以问题不在"拖拽事件太密"；
 * - 但每个拖拽帧都会经 `AppFrame` 的 `ResizeObserver → actions.setViewportWidth(width)`
 *   把宽度写进 app 级 store，而 `AppFrame` 订阅了 `layoutInfo.viewportWidth`
 *   ⇒ **每帧 resize 都会重渲染整个三栏框架（含会话列）**；
 * - 流式输出走同步优先级（`dsh-client-ui-conversation` 内 8 处 `flushSync`，
 *   全仓库无 `startTransition`/`useDeferredValue`），二者只能抢主线程。
 *
 * 本模块实现"resize 期间暂停正文重排"这一常见优化：拖拽开始时把行容器宽度冻结在
 * 拖拽前的像素值并加 containment，拖拽结束后还原，正文只在松手时重排一次。
 *
 * 只做两件事：给官方容器加内联样式 → 还原内联样式。不改结构、不包装官方对象。
 */
export interface DragFreezeOptions {
  /** 是否启用（每次拖拽开始时读取，可随配置实时变化）。 */
  enabled: () => boolean
  /** 需要冻结重排的容器（按顺序取第一个命中的），默认官方 data 契约。 */
  targets?: readonly string[]
  /** 视为尺寸手柄的元素，默认官方 data 契约。 */
  handles?: readonly string[]
  /** 安全兜底：拖拽开始后最长冻结时长（毫秒），超时强制还原。 */
  maxHoldMs?: number
  log?: (message: string) => void
}

export interface DragFreezeHandle {
  /** 当前是否处于冻结状态。 */
  active(): boolean
  /** 撤销监听并还原样式。 */
  dispose(): void
}

const DEFAULT_TARGETS = ['[data-chat-flow]', '[data-conversation-content]'] as const
/** 尺寸手柄：官方左侧栏手柄、通用 separator、dockkit 分栏手柄（另有 cursor 兜底）。 */
const DEFAULT_HANDLES = [
  '[data-side]',
  '[role="separator"]',
  '[data-dockkit-split-button]',
  '[data-dockkit-split]',
  '[data-dockkit-split-handle]',
] as const
/** 光标为"可拖拽调尺寸"形状时也视为手柄（官方换手柄结构时的兜底）。 */
const RESIZE_CURSORS = new Set(['col-resize', 'ew-resize', 'row-resize', 'ns-resize'])
const CONTAIN_VALUE = 'layout paint style'
/**
 * 冻结时写入的属性。
 * **必须同时锁 flex**：flex 子项的主轴尺寸由 flex-basis 决定，只写 width 会被布局忽略
 * （第一版即因此"看起来冻结了、正文照样重排"）。
 */
// 用 flex 长手属性而非 flex 简写：简写 removeProperty 不一定清得掉（jsdom 复现，浏览器同源风险）
const FROZEN_PROPS = [
  'width',
  'min-width',
  'max-width',
  'flex-grow',
  'flex-shrink',
  'flex-basis',
  'contain',
] as const
/** 冻结标记：还原时按标记查找，避免依赖捕获值（多实例/重载后也能自愈）。 */
const FROZEN_ATTR = 'data-turn-fold-drag-frozen'

interface SavedProp {
  name: string
  value: string
  priority: string
}

/** 安装拖拽冻结；返回句柄用于查询状态与卸载。 */
export function installDragFreeze(doc: Document, options: DragFreezeOptions): DragFreezeHandle {
  const targets = options.targets ?? DEFAULT_TARGETS
  const handles = options.handles ?? DEFAULT_HANDLES
  const maxHoldMs = options.maxHoldMs ?? 10_000

  let pointerId: number | null = null
  let frozen: { element: HTMLElement; previous: SavedProp[] } | null = null
  let safety: ReturnType<typeof setTimeout> | null = null
  let disposed = false

  const findTarget = (): HTMLElement | null => {
    for (const selector of targets) {
      const found = doc.querySelector(selector)
      if (found instanceof HTMLElement) return found
    }
    return null
  }

  const matchesHandle = (node: EventTarget | null): boolean => {
    const element = node as Element | null
    if (element === null || typeof element.closest !== 'function') return false
    if (handles.some((selector) => element.closest(selector) !== null)) return true
    // 兜底：官方换了手柄结构时，按 computed cursor 认（向上最多 4 层）
    const view = doc.defaultView
    if (view === null) return false
    let current: Element | null = element
    for (let depth = 0; current !== null && depth < 4; depth += 1) {
      if (RESIZE_CURSORS.has(view.getComputedStyle(current).cursor)) return true
      current = current.parentElement
    }
    return false
  }

  const release = (reason: string): void => {
    if (safety !== null) {
      clearTimeout(safety)
      safety = null
    }
    pointerId = null
    if (frozen === null) return
    const { element, previous } = frozen
    frozen = null
    for (const prop of previous) {
      if (prop.value === '') element.style.removeProperty(prop.name)
      else element.style.setProperty(prop.name, prop.value, prop.priority)
    }
    element.removeAttribute(FROZEN_ATTR)
    // 自愈：页面热更/旧实例卸载残留的冻结标记，一并清掉
    for (const stale of Array.from(doc.querySelectorAll('[' + FROZEN_ATTR + ']'))) {
      if (!(stale instanceof HTMLElement)) continue
      stale.removeAttribute(FROZEN_ATTR)
      for (const name of FROZEN_PROPS) stale.style.removeProperty(name)
    }
    options.log?.('拖拽结束（' + reason + '）：恢复正文重排')
  }

  /** 冻结正文重排；返回是否真的进入了冻结态。 */
  const freeze = (): boolean => {
    const target = findTarget()
    // 空白会话没有正文可冻结：不进入冻结态，避免留下无意义的内联样式
    if (target === null) return false
    const width = Math.round(target.getBoundingClientRect().width)
    const previous: SavedProp[] = FROZEN_PROPS.map((name) => ({
      name,
      value: target.style.getPropertyValue(name),
      priority: target.style.getPropertyPriority(name),
    }))
    if (width > 0) {
      const px = width + 'px'
      // flex 布局下 width/min/max 都可能被 flex-basis 覆盖 ⇒ 同时钉住 flex 基础尺寸
      target.style.setProperty('width', px, 'important')
      target.style.setProperty('min-width', px, 'important')
      target.style.setProperty('max-width', px, 'important')
      target.style.setProperty('flex-grow', '0', 'important')
      target.style.setProperty('flex-shrink', '0', 'important')
      target.style.setProperty('flex-basis', px, 'important')
    }
    target.style.setProperty('contain', CONTAIN_VALUE, 'important')
    target.setAttribute(FROZEN_ATTR, '1')
    frozen = { element: target, previous }
    safety = setTimeout(() => release('超时兜底'), maxHoldMs)
    options.log?.('拖拽开始：冻结正文宽度 ' + width + 'px（期间不重排）')
    return true
  }

  const onPointerDown = (event: PointerEvent): void => {
    if (disposed || pointerId !== null) return
    if (event.button !== 0 || !options.enabled() || !matchesHandle(event.target)) return
    // 先确认冻结成功再进入"拖拽中"，否则会把空会话误判成冻结态
    if (!freeze()) return
    pointerId = event.pointerId
  }

  const onPointerEnd = (event: PointerEvent): void => {
    if (pointerId === null || event.pointerId !== pointerId) return
    release('指针结束')
  }

  const onInterrupt = (): void => {
    if (pointerId !== null) release('中断')
  }

  const onVisibility = (): void => {
    if (doc.visibilityState === 'hidden') onInterrupt()
  }

  doc.addEventListener('pointerdown', onPointerDown, true)
  doc.addEventListener('pointerup', onPointerEnd, true)
  doc.addEventListener('pointercancel', onPointerEnd, true)
  doc.addEventListener('lostpointercapture', onPointerEnd, true)
  doc.addEventListener('visibilitychange', onVisibility)
  doc.defaultView?.addEventListener('blur', onInterrupt)

  return {
    active: () => frozen !== null,
    dispose() {
      if (disposed) return
      disposed = true
      doc.removeEventListener('pointerdown', onPointerDown, true)
      doc.removeEventListener('pointerup', onPointerEnd, true)
      doc.removeEventListener('pointercancel', onPointerEnd, true)
      doc.removeEventListener('lostpointercapture', onPointerEnd, true)
      doc.removeEventListener('visibilitychange', onVisibility)
      doc.defaultView?.removeEventListener('blur', onInterrupt)
      release('卸载')
    },
  }
}
