import { pickPhrase } from './phrases.js'
import shimmerStyles from './shimmer.module.css'

/**
 * 官方英文原文（alpha.2 及更早的唯一形态；保留作常量与文档基准）。
 * 注意：0.1.2-alpha.3 起官方 `chat.deepDiving` 随 locale 翻译（zh: 「深度求索中」），
 * 仅按此常量匹配会让中文环境永远判定失败 —— 匹配一律走
 * `DEFAULT_OFFICIAL_STATUS_TEXTS` 或调用方按当前 locale 动态提供的候选集。
 */
export const ORIGINAL_STATUS_TEXT = 'Deep diving...'

/**
 * 官方英文「运行中 + 已有时长」模板前缀（`message.turnProcess.deepDivingFor`
 * = "Deep diving for {duration}" 去掉占位符后的前半段）。**英文下它并不以
 * {@link ORIGINAL_STATUS_TEXT} 开头**（原文带省略号），所以必须单独作为候选，
 * 否则英文环境带时长的进行中文案永远命中不了。
 */
export const ORIGINAL_STATUS_TEXT_WITH_DURATION = 'Deep diving for '

/**
 * 官方状态原文候选集（静态兜底）：当前 DSH 官方翻译的已知值。
 * 优先使用调用方按 active locale 动态解析的候选（client 端绑定官方 `chat`
 * 命名空间读 `chat.deepDiving` 与 `message.turnProcess.deepDivingFor`）；
 * 字典不可得时才回退本表。
 *
 * **匹配语义是前缀匹配**（见 {@link matchOfficialStatus}）：命中候选后其后的后缀
 * （如「，用时 12s」）会被原样保留，因此中文只需给到「深度求索中」一个候选即可
 * 同时覆盖无时长与带时长两种形态。
 */
export const DEFAULT_OFFICIAL_STATUS_TEXTS: readonly string[] = [
  ORIGINAL_STATUS_TEXT,
  ORIGINAL_STATUS_TEXT_WITH_DURATION,
  '深度求索中',
]

/**
 * 官方状态原文提供者：每次 patch 时调用，按当前 locale 返回候选文本集。
 * 返回空数组时由 patcher 内部回退到 {@link DEFAULT_OFFICIAL_STATUS_TEXTS}。
 */
export type OfficialTextProvider = () => readonly string[]

/**
 * 状态元素选择器（0.1.7-alpha.1 起）。
 *
 * 官方把**可见**状态文案从 `div[role="status"][aria-live="polite"]` 挪到了回合过程
 * 按钮内嵌的首个 `<span>`：
 *
 * `<button type="button" data-turn-process="3" data-turn-process-tool-calls="43" aria-expanded="false><span class="…label">深度求索中，用时 12s</span><svg class="…chevron">…</svg></button>`
 *
 * 原先那个 `role=status` 节点已缩成 `span.visuallyHidden`（仅供屏幕阅读器，视觉上不存在，
 * 且文本只有裸 `chat.deepDiving`、不含时长）。定位改用官方稳定的 data 属性锚到按钮，
 * 再取其**直接** span 子节点（chevron 是 svg，不会误选；嵌套 span 也不会被误选）。
 */
export const STATUS_SELECTOR = '[data-turn-process] > span'

/** The chat flow column carries this stable attribute. */
export const FLOW_SELECTOR = '[data-chat-flow]'

/** 本插件的扫光类名（CSS Modules 哈希后），供测试与探针断言。 */
export const SHIMMER_CLASS = shimmerStyles.shimmer

/**
 * 官方 TextShimmer 的 spread 口径：`--dsh-text-shimmer-spread = 文本长度 × 8px`
 * （口径抄官方 primitives 的 TextShimmer 实现）。**缺这个自定义属性会让
 * `calc(50% - var(--dsh-text-shimmer-spread))` 整条失效 —— 动效静默消失**，
 * 所以每次写文本后都必须按当前文本长度重算。
 */
const SHIMMER_SPREAD_PER_CHAR = 8

/**
 * 开/关状态元素上的官方扫光动效。
 *
 * 0.1.7-alpha.1 起官方只在工具步骤标题与命令卡片摘要上挂 TextShimmer，回合过程
 * 按钮的 label 不再有它（状态文案成了纯白静态文字）；本插件把它补回状态文案。
 * 关闭时三个痕迹都要清掉：回合结束后按钮复用同一 DOM 节点，只清一半会让
 * 「已完成工作」继续扫光。
 */
function setShimmer(el: Element, active: boolean): void {
  if (!(el instanceof HTMLElement)) return
  if (!active) {
    el.classList.remove(SHIMMER_CLASS)
    el.removeAttribute('data-text-shimmer')
    el.style.removeProperty('--dsh-text-shimmer-spread')
    return
  }
  el.classList.add(SHIMMER_CLASS)
  el.setAttribute('data-text-shimmer', '')
  el.style.setProperty(
    '--dsh-text-shimmer-spread',
    `${(el.textContent ?? '').length * SHIMMER_SPREAD_PER_CHAR}px`,
  )
}

export interface StatusConfig {
  enabled: boolean
  phrases: readonly string[]
  /** 任务进行中的定时刷新间隔（秒）；0 = 关闭（仅每轮任务开始时刷新）。 */
  refreshInterval: number
}

function normalizeOfficialTexts(officialTexts: readonly string[]): readonly string[] {
  // 空候选视为调用方放弃（异常态）：回退静态双语表，避免静默失效。
  const texts = officialTexts.map((s) => s.trim()).filter((s) => s !== '')
  return texts.length > 0 ? texts : DEFAULT_OFFICIAL_STATUS_TEXTS
}

/**
 * 命中官方运行中文案时返回**命中的候选原文**（调用方据此保留其后的后缀），未命中返回 null。
 *
 * 前缀语义是 0.1.7-alpha.1 的硬要求：官方把「用时」拼进了同一个文本节点
 * （`message.turnProcess.deepDivingFor` → 「深度求索中，用时 12s」，每秒重渲染），
 * 原先的「精确相等」匹配会让插件在真实会话里静默失效。
 */
export function matchOfficialStatus(
  el: Element,
  officialTexts: readonly string[] = DEFAULT_OFFICIAL_STATUS_TEXTS,
): string | null {
  const first = el.firstChild
  if (first === null || first.nodeType !== Node.TEXT_NODE) return null
  const body = (first.textContent ?? '').trimStart()
  for (const candidate of normalizeOfficialTexts(officialTexts)) {
    if (body.startsWith(candidate)) return candidate
  }
  return null
}

/** Whether the element still shows one of the official original texts. */
export function isOriginalStatus(
  el: Element,
  officialTexts: readonly string[] = DEFAULT_OFFICIAL_STATUS_TEXTS,
): boolean {
  return matchOfficialStatus(el, officialTexts) !== null
}

/** 当前文本 trimStart 之前的前导空白（写回时原样保留）。 */
function leadingWhitespace(raw: string): string {
  return raw.slice(0, raw.length - raw.trimStart().length)
}

/**
 * Replace the official status text with the phrase, **keeping whatever followed the
 * official prefix**（0.1.7 的「，用时 12s」时长后缀），and leaves other children untouched.
 * Returns false when the text is not one of the official originals (already patched,
 * or upstream changed) — no-op then.
 */
export function patchStatusText(
  el: Element,
  phrase: string,
  officialTexts: readonly string[] = DEFAULT_OFFICIAL_STATUS_TEXTS,
): boolean {
  const first = el.firstChild
  if (first === null || first.nodeType !== Node.TEXT_NODE) return false
  const matched = matchOfficialStatus(el, officialTexts)
  if (matched === null) return false
  const raw = first.textContent ?? ''
  first.textContent = leadingWhitespace(raw) + phrase + raw.trimStart().slice(matched.length)
  return true
}

/** Write `phrase + suffix` into the element's first text node regardless of current text. */
function writeStatusText(el: Element, phrase: string, suffix: string): void {
  const first = el.firstChild
  if (first === null || first.nodeType !== Node.TEXT_NODE) return
  first.textContent = leadingWhitespace(first.textContent ?? '') + phrase + suffix
}

/**
 * Watches the chat flow for the official status element and replaces its text
 * with a random phrase: once per AI turn (per element mount), and — when
 * `refreshInterval > 0` — again every `refreshInterval` seconds while the
 * turn is still running (1s tick compares wall time, so the setting takes
 * effect live). Config is read fresh on every patch.
 *
 * 0.1.7-alpha.1：官方在运行中会把「，用时 12s」写进同一文本节点并**每秒重渲染**，
 * 因此短语与官方后缀分开记录 —— 每次重补都只换短语、时长后缀原样保留。
 */
export class StatusPatcher {
  private observer: MutationObserver | null = null
  private timer: ReturnType<typeof setInterval> | null = null
  /** Phrase + official suffix chosen per mounted element, kept stable across React text rewrites. */
  private readonly chosen = new WeakMap<Element, { phrase: string; suffix: string }>()
  private lastIndex = -1
  /** Wall-clock moment of the last phrase change; the timer refreshes from here. */
  private lastRefreshAt = 0

  constructor(
    private readonly root: Document,
    private readonly getConfig: () => StatusConfig,
    /** 官方原文候选（按当前 locale 动态解析）；缺省回退静态双语表。 */
    private readonly getOfficialTexts: OfficialTextProvider = () => DEFAULT_OFFICIAL_STATUS_TEXTS,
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
    const officialTexts = this.getOfficialTexts()
    const matched = matchOfficialStatus(el, officialTexts)
    if (matched === null) {
      // 不是官方运行中文案：要么是本插件刚写进去的短语（保持动效），要么是回合
      // 结束后官方写的「已完成工作」等（撤掉动效）。不能无条件撤 —— 我们自己那次
      // 写入也会触发 characterData，无条件撤会让动效刚开就被自己关掉。
      this.reconcileShimmer(el)
      return
    }
    const config = this.getConfig()
    if (!config.enabled || config.phrases.length === 0) {
      setShimmer(el, false)
      return
    }
    const raw = el.firstChild?.textContent ?? ''
    // 官方前缀之后的一切都原样保留：0.1.7 是「，用时 12s」（每秒变），旧版本是空串。
    const suffix = raw.trimStart().slice(matched.length)
    let phrase = this.chosen.get(el)?.phrase
    if (phrase === undefined) {
      const pick = pickPhrase(config.phrases, this.lastIndex)
      this.lastIndex = pick.index
      phrase = pick.phrase
      // 新一轮任务开始（元素首次挂载）：从此刻起计时，轮中每 interval 秒刷新。
      this.lastRefreshAt = Date.now()
    }
    this.chosen.set(el, { phrase, suffix })
    writeStatusText(el, phrase, suffix)
    setShimmer(el, true)
  }

  /** 元素已不显示官方运行中文案时：还挂着自己的短语就保留动效，否则撤掉。 */
  private reconcileShimmer(el: Element): void {
    const own = this.chosen.get(el)
    const text = el.firstChild?.textContent ?? ''
    if (own !== undefined && text.startsWith(own.phrase)) return
    setShimmer(el, false)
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
    const suffix = this.chosen.get(el)?.suffix ?? ''
    this.chosen.set(el, { phrase: pick.phrase, suffix })
    writeStatusText(el, pick.phrase, suffix)
    // 短语长度变了 → spread 必须跟着重算（否则扫光带宽度与文本对不上）。
    setShimmer(el, true)
  }
}
