import { pickPhrase } from './phrases.js'

/** The official hard-coded status text this plugin replaces (graceful no-op if upstream changes it). */
export const ORIGINAL_STATUS_TEXT = 'Deep diving...'

/** Status element selector: unique in the app (aria-live="polite" appears once). */
export const STATUS_SELECTOR = 'div[role="status"][aria-live="polite"]'

/** The chat flow column carries this stable attribute. */
export const FLOW_SELECTOR = '[data-chat-flow]'

export interface StatusConfig {
  enabled: boolean
  phrases: readonly string[]
  /** 任务进行中的定时刷新间隔（秒）；0 = 关闭（仅每轮任务开始时刷新）。 */
  refreshInterval: number
}

/** Whether the element still shows the official original text. */
export function isOriginalStatus(el: Element): boolean {
  const first = el.firstChild
  return (
    first !== null &&
    first.nodeType === Node.TEXT_NODE &&
    (first.textContent ?? '').trim() === ORIGINAL_STATUS_TEXT
  )
}

/**
 * Replace the official text node with the phrase; leaves the run-clock span
 * and any other children untouched. Returns false when the text is not the
 * original (already patched, or upstream changed) — no-op then.
 */
export function patchStatusText(el: Element, phrase: string): boolean {
  const first = el.firstChild
  if (first === null || first.nodeType !== Node.TEXT_NODE) return false
  if ((first.textContent ?? '').trim() !== ORIGINAL_STATUS_TEXT) return false
  first.textContent = phrase
  return true
}

/** Write the phrase into the element's first text node regardless of current text. */
function writeStatusText(el: Element, phrase: string): void {
  const first = el.firstChild
  if (first !== null && first.nodeType === Node.TEXT_NODE) first.textContent = phrase
}

/**
 * Watches the chat flow for the official status element and replaces its text
 * with a random phrase: once per AI turn (per element mount), and — when
 * `refreshInterval > 0` — again every `refreshInterval` seconds while the
 * turn is still running (1s tick compares wall time, so the setting takes
 * effect live). Config is read fresh on every patch.
 */
export class StatusPatcher {
  private observer: MutationObserver | null = null
  private timer: ReturnType<typeof setInterval> | null = null
  /** Phrase chosen per mounted element, kept stable across React text rewrites. */
  private readonly chosen = new WeakMap<Element, string>()
  private lastIndex = -1
  /** Wall-clock moment of the last phrase change; the timer refreshes from here. */
  private lastRefreshAt = 0

  constructor(
    private readonly root: Document,
    private readonly getConfig: () => StatusConfig,
  ) {}

  start(): void {
    this.patchExisting()
    this.observer = new MutationObserver((records) => {
      for (const record of records) {
        if (record.type === 'characterData') {
          const parent = record.target.parentElement
          if (parent !== null && parent.matches(STATUS_SELECTOR)) this.tryPatch(parent)
          continue
        }
        // NodeList has no [Symbol.iterator] here: the package tsconfig's explicit
        // lib list (["ES2022", "DOM"]) excludes "DOM.Iterable". Use the declared forEach.
        record.addedNodes.forEach((node) => {
          if (node.nodeType === Node.ELEMENT_NODE) this.handleSubtree(node as Element)
        })
      }
    })
    this.observer.observe(this.root.body ?? this.root, {
      childList: true,
      subtree: true,
      characterData: true,
    })
    // 1s tick: cheap, and the interval setting is re-read live on every tick.
    this.timer = setInterval(() => this.tick(), 1000)
  }

  dispose(): void {
    this.observer?.disconnect()
    this.observer = null
    if (this.timer !== null) {
      clearInterval(this.timer)
      this.timer = null
    }
  }

  private patchExisting(): void {
    const flow = this.root.querySelector(FLOW_SELECTOR)
    if (flow === null) return
    const status = flow.querySelector(STATUS_SELECTOR)
    if (status !== null) this.tryPatch(status)
  }

  private handleSubtree(root: Element): void {
    const flow = root.matches(FLOW_SELECTOR)
      ? root
      : (root.closest(FLOW_SELECTOR) ?? root.querySelector(FLOW_SELECTOR))
    if (flow === null) return
    const status = flow.querySelector(STATUS_SELECTOR)
    if (status !== null) this.tryPatch(status)
  }

  private tryPatch(el: Element): void {
    if (!isOriginalStatus(el)) return
    const config = this.getConfig()
    if (!config.enabled || config.phrases.length === 0) return
    let phrase = this.chosen.get(el)
    if (phrase === undefined) {
      const pick = pickPhrase(config.phrases, this.lastIndex)
      this.lastIndex = pick.index
      phrase = pick.phrase
      this.chosen.set(el, phrase)
      // 新一轮任务开始（元素首次挂载）：从此刻起计时，轮中每 interval 秒刷新。
      this.lastRefreshAt = Date.now()
    }
    patchStatusText(el, phrase)
  }

  /** Mid-turn refresh: force a new phrase on every status element this patcher
   * took over at mount. Scoping to `chosen` keeps the no-repeat chain from
   * being consumed by unrelated elements (other sessions, stale DOM), which
   * could make the target element pick the same phrase it already shows. */
  private tick(): void {
    const config = this.getConfig()
    if (!config.enabled || config.phrases.length === 0 || config.refreshInterval <= 0) return
    const now = Date.now()
    if (now - this.lastRefreshAt < config.refreshInterval * 1000) return
    this.root.querySelectorAll(STATUS_SELECTOR).forEach((el) => {
      if (this.chosen.has(el)) this.forcePatch(el)
    })
    this.lastRefreshAt = now
  }

  /** Unconditionally pick a fresh phrase for the element (mount path stays in tryPatch). */
  private forcePatch(el: Element): void {
    const config = this.getConfig()
    if (!config.enabled || config.phrases.length === 0) return
    const pick = pickPhrase(config.phrases, this.lastIndex)
    this.lastIndex = pick.index
    this.chosen.set(el, pick.phrase)
    writeStatusText(el, pick.phrase)
  }
}
