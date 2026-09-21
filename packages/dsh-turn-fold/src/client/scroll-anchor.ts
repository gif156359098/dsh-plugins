import { atBottom } from './window-policy.js'

/**
 * 折叠锚定守卫。
 *
 * 官方在 `hasMore`（历史未加载完）时一刀切关掉折叠，目的就是"用户往回阅读时脚下不改高度"；
 * 本地补丁 ② 移除了该门控（长会话省 DOM），于是翻页之后新折叠的行会改变内容高度，
 * 而官方锚定只补偿"上方插入内容"，视口就漂到别的轮次（实测：3 行折叠 ⇒ −80px）。
 *
 * 这里把那条规则补回来：**按 key 追踪"用户停手时视口顶部那一行"**，
 * 折叠/展开使它的屏幕位置移动多少，就反向修正多少 `scrollTop`，让它回到原处。
 * 关键点：折叠会把内容整体上拉，导致"当前视口顶部那一行"换成后面某一行——
 * 所以不能按"当前顶部行"比较，必须追踪同一行（`14:assistant-step2:6` 这类 key）。
 *
 * 三种情形不介入：①用户贴着底部（交给官方跟随底部）；②滚动位置已被用户或官方改过（只更新基准）；
 * ③被追踪的行已不在 DOM（说明窗口被回收/换页）——此时改用当前顶部行重新立基准。
 */

export interface FoldAnchorGuardDeps {
  root: Document
  enabled(): boolean
  log?(message: string, detail?: unknown): void
}

export interface FoldAnchorGuard {
  start(): void
  dispose(): void
  /** 立即检查一次（MutationObserver 之外的兜底与测试入口）。 */
  check(): void
}

/** 判定"贴着底部"的松弛量：此时由官方跟随底部负责，守卫不介入。 */
const BOTTOM_SLACK_PX = 48
/** 小于该位移视为取整噪声。 */
const MIN_SHIFT_PX = 2
/** 兜底自检间隔：MutationObserver 覆盖不到的布局变化（字体/图片/异步高度）。 */
const SWEEP_MS = 1000
/** 最近有过用户输入的宽限窗口：期间不介入（用户正在滚动时不该跟他抢滚动条）。 */
const INPUT_GRACE_MS = 300
/** 滚动落定判定：最后一次滚动事件之后这么久才允许修正（惯性滚动期间不动）。 */
const SCROLL_SETTLE_MS = 250

interface Anchor {
  key: string
  /** 该行顶端相对滚动容器顶端的距离（屏幕位置）。 */
  screen: number
}

interface Baseline extends Anchor {
  scrollTop: number
}

export function createFoldAnchorGuard(deps: FoldAnchorGuardDeps): FoldAnchorGuard {
  let disposed = false
  let observer: MutationObserver | null = null
  let timer: number | null = null
  let rafId: number | null = null
  let scrollportEl: HTMLElement | null = null
  let baseline: Baseline | null = null
  /**
   * 最近一次用户输入（滚轮/按键/指针/触摸）的时间戳。
   * 判据必须看"用户是否在动"，不能看 `scrollTop` 是否变化——官方分页锚定自己也会改
   * `scrollTop`（实测：每次检查都撞上"滚动位置变了"而被误判成用户滚动，守卫从不修正）。
   */
  let lastInputAt = 0
  /** 上一次滚动事件时间：滚动落定（含惯性）之前不介入。 */
  let lastScrollAt = 0
  let inputSettleTimer: number | null = null

  const scrollport = (): HTMLElement | null =>
    deps.root.querySelector<HTMLElement>('[data-conversation-scroll]')

  const rectOf = (el: HTMLElement, node: HTMLElement): Anchor | null => {
    const key = node.getAttribute('data-chat-flow-key')
    if (key === null) return null
    const box = el.getBoundingClientRect()
    return { key, screen: node.getBoundingClientRect().top - box.top }
  }

  const rowByKey = (el: HTMLElement, key: string): HTMLElement | null => {
    const rows = el.querySelectorAll<HTMLElement>('[data-chat-flow-key]')
    for (let i = 0; i < rows.length; i += 1) {
      const row = rows[i]
      if (row !== undefined && row.getAttribute('data-chat-flow-key') === key) return row
    }
    return null
  }

  /** 视口顶部那一行（第一个底边越过容器顶端的会话行）。 */
  const topRow = (el: HTMLElement): HTMLElement | null => {
    const rows = el.querySelectorAll<HTMLElement>('[data-chat-flow-key]')
    if (rows.length === 0) return null
    const box = el.getBoundingClientRect()
    for (let i = 0; i < rows.length; i += 1) {
      const row = rows[i]
      if (row === undefined) continue
      if (row.getBoundingClientRect().bottom <= box.top + 1) continue
      return row
    }
    return null
  }

  const measure = (
    el: HTMLElement,
    key: string | null,
  ): { anchor: Anchor; tracked: boolean } | null => {
    const tracked = key === null ? null : rowByKey(el, key)
    if (tracked !== null) {
      const anchor = rectOf(el, tracked)
      if (anchor !== null) return { anchor, tracked: true }
    }
    const top = topRow(el)
    if (top === null) return null
    const anchor = rectOf(el, top)
    return anchor === null ? null : { anchor, tracked: false }
  }

  /**
   * 只更新基准、不做修正。**用户停手后必须调用**——否则基准停在用户滚动前的位置，
   * 用户自己滚上去之后第一条变更落地时，守卫会把"用户位移"当成布局位移，
   * 把用户按回滚动前的位置（实测症状：向上滚一点就被劫持回当前节点的折叠起始处）。
   */
  const refreshBaseline = (): void => {
    if (disposed || !deps.enabled()) {
      baseline = null
      return
    }
    const el = scrollport()
    if (el === null || el.clientHeight <= 0) {
      baseline = null
      return
    }
    // 用户滚到了新位置 ⇒ 重新锚定到"当前视口顶部那一行"
    const measured = measure(el, null)
    if (measured === null) {
      baseline = null
      return
    }
    baseline = { key: measured.anchor.key, screen: measured.anchor.screen, scrollTop: el.scrollTop }
  }

  /** 只记时间戳（不测量）：滚动刚落定之前（含触摸惯性）不介入。 */
  const onScroll = (): void => {
    if (disposed) return
    lastScrollAt = Date.now()
  }

  /** 输出中：内容自己在长，交给官方吸底/自身更新，守卫不介入。 */
  const streaming = (): boolean => deps.root.querySelector('[data-streaming]') !== null

  const check = (): void => {
    rafId = null
    if (disposed || !deps.enabled()) {
      baseline = null
      return
    }
    const el = scrollport()
    if (el === null || el.clientHeight <= 0) {
      baseline = null
      return
    }
    const metrics = {
      scrollTop: el.scrollTop,
      clientHeight: el.clientHeight,
      scrollHeight: el.scrollHeight,
    }
    if (atBottom(metrics, BOTTOM_SLACK_PX)) {
      baseline = null
      return
    }
    const measured = measure(el, baseline?.key ?? null)
    if (measured === null) {
      baseline = null
      return
    }
    const { anchor } = measured
    const previous = baseline
    const interacting = Date.now() - lastInputAt < INPUT_GRACE_MS
    if (previous === null || !measured.tracked) {
      baseline = { key: anchor.key, screen: anchor.screen, scrollTop: el.scrollTop }
      return
    }
    // 用户正在滚（输入宽限期）或滚动刚发生（含惯性）⇒ **什么都不做、也不改基准**：
    // 基准由"输入停手后"的刷新负责跟上用户的新位置，这样用户自己的滚动永远不会被当成布局位移。
    if (interacting || Date.now() - lastScrollAt < SCROLL_SETTLE_MS) return
    if (streaming()) {
      // 输出中内容自己在长：交给官方，基准跟上
      baseline = { key: anchor.key, screen: anchor.screen, scrollTop: el.scrollTop }
      return
    }
    // 判据：锚点行的**屏幕位置**相对基准变了多少。官方对"上方插入内容"的锚定补偿到位时
    // 这个值为 0（不会重复补偿）；只有"改高度却没补偿"（折叠）才会留下残余位移。
    const shift = anchor.screen - previous.screen
    if (Math.abs(shift) < MIN_SHIFT_PX) {
      baseline = { key: anchor.key, screen: anchor.screen, scrollTop: el.scrollTop }
      return
    }
    el.scrollTop = el.scrollTop + shift
    baseline = { key: anchor.key, screen: anchor.screen, scrollTop: el.scrollTop }
    deps.log?.('折叠位移补偿', Math.round(shift) + 'px')
  }

  /**
   * 文档自己的 window：MutationObserver 回调里**全局 window/requestAnimationFrame 不保证可见**
   * （jsdom 下回调在 jsdom 内部上下文执行，看不到测试环境的全局），所以一律从文档取。
   */
  const view = (): Window | null => deps.root.defaultView

  const schedule = (): void => {
    if (disposed || rafId !== null) return
    const win = view()
    const raf =
      win !== null && typeof win.requestAnimationFrame === 'function'
        ? win.requestAnimationFrame.bind(win)
        : null
    if (raf === null) {
      // 没有 rAF（无头/非可视环境）：直接检查，语义不变，只是不做帧合并
      check()
      return
    }
    rafId = raf(check)
  }

  const onInput = (): void => {
    lastInputAt = Date.now()
    // 输入停手后把基准跟到用户的新位置（否则用户位移会被当成布局位移修正回去）
    if (inputSettleTimer !== null) {
      const win = view()
      if (win !== null && typeof win.clearTimeout === 'function') win.clearTimeout(inputSettleTimer)
    }
    const win = view()
    inputSettleTimer =
      win !== null && typeof win.setTimeout === 'function'
        ? win.setTimeout(refreshBaseline, INPUT_GRACE_MS)
        : null
  }

  return {
    start(): void {
      if (disposed) return
      check() // 先立基准
      deps.root.addEventListener('wheel', onInput, { passive: true })
      deps.root.addEventListener('pointerdown', onInput, { passive: true })
      deps.root.addEventListener('keydown', onInput)
      deps.root.addEventListener('touchmove', onInput, { passive: true })
      scrollportEl = scrollport()
      scrollportEl?.addEventListener('scroll', onScroll, { passive: true })

      observer = new MutationObserver(schedule)
      observer.observe(deps.root, {
        childList: true,
        subtree: true,
        attributes: true,
        attributeFilter: ['hidden', 'data-turn-process-hidden'],
      })
      const win = view()
      if (win !== null && typeof win.setInterval === 'function')
        timer = win.setInterval(check, SWEEP_MS)
    },
    check,
    dispose(): void {
      if (disposed) return
      disposed = true
      deps.root.removeEventListener('wheel', onInput)
      deps.root.removeEventListener('pointerdown', onInput)
      deps.root.removeEventListener('keydown', onInput)
      deps.root.removeEventListener('touchmove', onInput)
      scrollportEl?.removeEventListener('scroll', onScroll)
      scrollportEl = null
      if (inputSettleTimer !== null) {
        const win = view()
        if (win !== null && typeof win.clearTimeout === 'function')
          win.clearTimeout(inputSettleTimer)
        inputSettleTimer = null
      }

      observer?.disconnect()
      observer = null
      const win = view()
      if (timer !== null && win !== null && typeof win.clearInterval === 'function') {
        win.clearInterval(timer)
      }
      if (rafId !== null && win !== null && typeof win.cancelAnimationFrame === 'function') {
        win.cancelAnimationFrame(rafId)
      }
      timer = null
      rafId = null
      baseline = null
    },
  }
}
