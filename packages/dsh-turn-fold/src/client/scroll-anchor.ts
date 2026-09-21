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
  let baseline: Baseline | null = null
  /**
   * 最近一次用户输入（滚轮/按键/指针/触摸）的时间戳。
   * 判据必须看"用户是否在动"，不能看 `scrollTop` 是否变化——官方分页锚定自己也会改
   * `scrollTop`（实测：每次检查都撞上"滚动位置变了"而被误判成用户滚动，守卫从不修正）。
   */
  let lastInputAt = 0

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
    if (previous === null || !measured.tracked || interacting) {
      // 首次 / 追踪行已不在 DOM / 用户正在滚动 ⇒ 只更新基准
      baseline = { key: anchor.key, screen: anchor.screen, scrollTop: el.scrollTop }
      return
    }
    const shift = anchor.screen - previous.screen
    baseline = { key: anchor.key, screen: anchor.screen, scrollTop: el.scrollTop }
    if (Math.abs(shift) < MIN_SHIFT_PX) return
    el.scrollTop = el.scrollTop + shift
    baseline = { key: anchor.key, screen: previous.screen, scrollTop: el.scrollTop }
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
  }

  return {
    start(): void {
      if (disposed) return
      check() // 先立基准
      deps.root.addEventListener('wheel', onInput, { passive: true })
      deps.root.addEventListener('pointerdown', onInput, { passive: true })
      deps.root.addEventListener('keydown', onInput)
      deps.root.addEventListener('touchmove', onInput, { passive: true })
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
