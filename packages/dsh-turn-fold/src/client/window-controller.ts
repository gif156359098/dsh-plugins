import { shouldLoadOlder, shouldRecycle, type ViewportMetrics } from './window-policy.js'
import type { FoldSettings } from './settings.js'

/**
 * 会话面的窄结构面：只声明本插件用到的官方成员。
 * 真实对象来自 `ctx.sessions.binding(sessionId).session`（SessionFace = ISession & ObservableSnapshot）。
 */
export interface SessionFaceLike {
  /** 官方分页：加载更早的历史（客户端 ISession 契约）。 */
  loadOlder(): Promise<void>
  /** 官方重建：释放旧事件窗口并从尾部重新打开（客户端 ISession 契约）。 */
  resync(): Promise<void>
  getSnapshot(): { hasMore?: boolean; running?: boolean; loadingOlder?: boolean }
}

export interface SessionWindowDeps {
  sessionId: string
  /** 惰性取会话面：会话可能在探针挂载之后才就绪。 */
  session(): SessionFaceLike | undefined
  root: Document
  settings(): FoldSettings
  /** 决策检查间隔（毫秒）。 */
  tickMs?: number
  now?(): number
  log?(message: string, detail?: unknown): void
}

export interface SessionWindowController {
  start(): void
  dispose(): void
  /** 立即评估一次（测试与滚动回调共用）。 */
  evaluate(): void
}

const DEFAULT_TICK_MS = 5000

/** 回收后"钉回底部"的观察窗口（毫秒）：覆盖 resync 重渲染 + 回合收尾折叠的落地时间。 */
const REPIN_WINDOW_MS = 2000
/** 连续多少帧高度不变即认为落地完成，停止钉底。 */
const REPIN_STABLE_FRAMES = 3

/**
 * 当前会话的窗口控制器（自动续页 + 空闲回收）。
 *
 * 全部走官方 API：续页优先**触发官方「加载更早」按钮**（等价用户点击，复用官方
 * key 锚定与滚动补偿），按钮不可用时回退 `session.loadOlder()`；回收调用
 * `session.resync()`，其语义正是"丢弃已加载事件窗口 + 从尾部重新打开"。
 */
export function createSessionWindowController(deps: SessionWindowDeps): SessionWindowController {
  const tickMs = deps.tickMs ?? DEFAULT_TICK_MS
  const now = deps.now ?? (() => Date.now())
  let scrollport: HTMLElement | null = null
  let timer: number | null = null
  let rafId: number | null = null
  let lastActivity = now()
  let loading = false
  let disposed = false
  /**
   * 回收过之后必须等用户再次交互（滚动/点击/按键）才允许再回收。
   * 否则停在底部不动的会话会每隔 delayMs 被 resync 一次（实测 45 秒内 2 次）。
   */
  let needActivityToRecycle = false
  /** 回收后"钉回底部"的观察窗口：resync 的重渲染与回合收尾折叠会分多次改动高度。 */
  let repinUntil = 0
  let repinStable = 0
  let repinLastHeight = -1
  let repinRafId: number | null = null
  /** 上一次评估时看到的内容高度：高度还在变说明布局没稳定，不能算"空闲"。 */
  let lastSeenHeight = -1

  const log = (message: string, detail?: unknown): void => deps.log?.(message, detail)

  const resolveScrollport = (): HTMLElement | null => {
    if (scrollport !== null && scrollport.isConnected) return scrollport
    const found = deps.root.querySelector('[data-conversation-scroll]')
    scrollport = found instanceof HTMLElement ? found : null
    return scrollport
  }

  const metrics = (el: HTMLElement): ViewportMetrics => ({
    scrollTop: el.scrollTop,
    clientHeight: el.clientHeight,
    scrollHeight: el.scrollHeight,
  })

  /**
   * 官方「加载更早」按钮：它位于 `[data-chat-flow]` 下、**不属于任何会话行**
   * 的包裹层里。按结构定位而不是按文案定位，避免依赖当前语言。
   */
  const olderButton = (): HTMLButtonElement | null => {
    const flow = deps.root.querySelector('[data-chat-flow]')
    if (flow === null) return null
    for (const child of Array.from(flow.children)) {
      if (child.hasAttribute('data-chat-flow-key')) continue
      const button = child.querySelector('button')
      if (button instanceof HTMLButtonElement) return button
    }
    return null
  }

  const windowState = (): { hasMore: boolean; loading: boolean } => {
    const snapshot = deps.session()?.getSnapshot()
    const button = olderButton()
    return {
      hasMore: snapshot?.hasMore !== false,
      // 官方在途信号优先（SessionSnapshot.loadingOlder），按钮 disabled 作为兜底
      loading: loading || snapshot?.loadingOlder === true || (button !== null && button.disabled),
    }
  }

  const triggerLoadOlder = (): void => {
    if (loading) return
    const button = olderButton()
    loading = true
    const done = (): void => {
      loading = false
      log('加载更早完成')
    }
    if (button !== null && !button.disabled) {
      log('触发官方「加载更早」按钮')
      button.click()
      // 官方按钮没有回执：轮询会话快照的 loadingOlder 收尾（最多 5 秒）
      let attempts = 0
      const settle = (): void => {
        attempts += 1
        if (deps.session()?.getSnapshot().loadingOlder !== true || attempts > 25) {
          done()
          return
        }
        window.setTimeout(settle, 200)
      }
      window.setTimeout(settle, 200)
      return
    }
    const session = deps.session()
    if (session === undefined) {
      loading = false
      return
    }
    log('回退 session.loadOlder()')
    void session.loadOlder().then(done, done)
  }

  const hasSelection = (): boolean => {
    const selection = deps.root.getSelection?.() ?? null
    return selection !== null && selection.isCollapsed === false
  }

  const streaming = (): boolean => deps.root.querySelector('[data-streaming]') !== null

  const stopRepin = (): void => {
    if (repinRafId !== null) {
      window.cancelAnimationFrame(repinRafId)
      repinRafId = null
    }
    repinUntil = 0
    repinStable = 0
    repinLastHeight = -1
  }

  /**
   * 钉底循环：每帧把视口钉到底部，直到高度**连续 REPIN_STABLE_FRAMES 帧不变**（认为落地完成）
   * 或超出 REPIN_WINDOW_MS 观察窗口。
   *
   * 单帧钉底不行——实测：resync 的重渲染与回合收尾折叠都在其后落地，那一帧量到的
   * `scrollHeight` 是旧值，内容变矮/变高后视口就停在底部之上。
   */
  const repinStep = (): void => {
    repinRafId = null
    if (disposed || repinUntil === 0) return
    const el = resolveScrollport()
    if (el === null) {
      stopRepin()
      return
    }
    if (el.scrollHeight !== repinLastHeight) {
      repinLastHeight = el.scrollHeight
      repinStable = 0
    } else {
      repinStable += 1
    }
    el.scrollTop = el.scrollHeight
    if (repinStable >= REPIN_STABLE_FRAMES || now() >= repinUntil) {
      stopRepin()
      return
    }
    repinRafId = window.requestAnimationFrame(repinStep)
  }

  const repinToBottom = (): void => {
    stopRepin()
    repinUntil = now() + REPIN_WINDOW_MS
    repinRafId = window.requestAnimationFrame(repinStep)
  }

  const recycle = (): void => {
    const session = deps.session()
    if (session === undefined) return
    log('回收会话窗口（resync）')
    void session.resync().then(
      () => {
        // 用户本就在底部：resync 落地后把视口钉回底部（观察窗口内持续钉，见 repinStep）
        if (!disposed) repinToBottom()
      },
      (error: unknown) => log('回收失败', error),
    )
  }

  const evaluate = (): void => {
    if (disposed) return
    const el = resolveScrollport()
    if (el === null) return
    const config = deps.settings()
    if (!config.enabled) return
    const view = metrics(el)
    // 内容高度还在变（流式收尾、折叠落地、resync 重排）说明布局没稳定：
    // 视为"有活动"，把空闲计时推后，避免在高度变动的瞬间做回收。
    if (view.scrollHeight !== lastSeenHeight) {
      lastSeenHeight = view.scrollHeight
      lastActivity = now()
    }
    const state = windowState()
    if (config.autoLoadOlder && shouldLoadOlder(view, state, config.loadTriggerScreens)) {
      triggerLoadOlder()
      return
    }
    if (!config.recycle) return
    const session = deps.session()
    const running = session?.getSnapshot().running === true || streaming()
    if (needActivityToRecycle) return
    if (
      shouldRecycle({
        idleMs: now() - lastActivity,
        delayMs: config.recycleDelaySeconds * 1000,
        metrics: view,
        hasSelection: hasSelection(),
        running,
      })
    ) {
      lastActivity = now()
      needActivityToRecycle = true
      recycle()
    }
  }

  const schedule = (): void => {
    if (disposed || rafId !== null) return
    rafId = window.requestAnimationFrame(() => {
      rafId = null
      evaluate()
    })
  }

  /** 任意活动：只刷新空闲计时（scroll 可能是程序自己触发的，不足以当作"用户回来了"）。 */
  const onActivity = (): void => {
    lastActivity = now()
    schedule()
  }

  /**
   * 用户意图：滚动/点击/按键/滚轮。回收闸门只由它清除——
   * 否则 resync 自己那次 `scrollTop = scrollHeight` 会立刻把闸门打开，空闲会话就会每 delayMs 被 resync 一次。
   */
  const onUserIntent = (): void => {
    needActivityToRecycle = false
    stopRepin()
    onActivity()
  }

  return {
    start(): void {
      if (disposed) return
      resolveScrollport()?.addEventListener('scroll', onActivity, { passive: true })
      deps.root.addEventListener('pointerdown', onUserIntent, { passive: true })
      deps.root.addEventListener('keydown', onUserIntent)
      deps.root.addEventListener('wheel', onUserIntent, { passive: true })
      deps.root.addEventListener('touchmove', onUserIntent, { passive: true })
      timer = window.setInterval(evaluate, tickMs)
      evaluate()
    },
    evaluate,
    dispose(): void {
      if (disposed) return
      disposed = true
      if (timer !== null) window.clearInterval(timer)
      if (rafId !== null) window.cancelAnimationFrame(rafId)
      stopRepin()
      scrollport?.removeEventListener('scroll', onActivity)
      deps.root.removeEventListener('pointerdown', onUserIntent)
      deps.root.removeEventListener('keydown', onUserIntent)
      deps.root.removeEventListener('wheel', onUserIntent)
      deps.root.removeEventListener('touchmove', onUserIntent)
    },
  }
}
