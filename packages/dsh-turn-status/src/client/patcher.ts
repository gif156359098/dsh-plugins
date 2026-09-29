import { pickPhrase } from './phrases.js'

/**
 * 官方英文原文（alpha.2 及更早的唯一形态；保留作常量与文档基准）。
 * 注意：0.1.2-alpha.3 起官方 `chat.deepDiving` 随 locale 翻译（zh: 「深度求索中」），
 * 仅按此常量匹配会让中文环境永远判定失败 —— 匹配一律走
 * `DEFAULT_OFFICIAL_STATUS_TEXTS` 或调用方按当前 locale 动态提供的候选集。
 */
export const ORIGINAL_STATUS_TEXT = 'Deep diving...'

/**
 * 官方英文「运行中 + 已有时长」模板前缀（旧 `message.turnProcess.deepDivingFor`、
 * 0.2.0 起 `chat.deepDivingFor` = "Deep diving for {duration}..." 去掉占位符后的前半段）。
 * **英文下它并不以 {@link ORIGINAL_STATUS_TEXT} 开头**（原文带省略号），所以必须单独作为候选，
 * 否则英文环境带时长的进行中文案永远命中不了。
 */
export const ORIGINAL_STATUS_TEXT_WITH_DURATION = 'Deep diving for '

/**
 * 官方状态原文候选集（静态兜底）：当前 DSH 官方翻译的已知值。
 * 优先使用调用方按 active locale 动态解析的候选（client 端绑定官方 `chat`
 * 命名空间读 `chat.deepDiving` 与 `chat.deepDivingFor`）；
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
 * 0.1.7-alpha.1 ~ 0.1.7 的可见状态锚点：**回合过程按钮内的 label span**。
 *
 * `<button type="button" data-turn-process="3" data-turn-process-tool-calls="43" aria-expanded="false><span class="…label">深度求索中，用时 12s</span><svg class="…chevron">…</svg></button>`
 *
 * 原先那个 `role=status` 节点已缩成 `span.visuallyHidden`（仅供屏幕阅读器，视觉上不存在，
 * 且文本只有裸 `chat.deepDiving`、不含时长）。定位用官方稳定的 data 属性锚到按钮，
 * 再取其**直接** span 子节点（chevron 是 svg，不会误选；嵌套 span 也不会被误选）。
 *
 * **0.2.0-rc.1 起该按钮只在回合 closed 后渲染**（运行中改用 {@link RUNNING_SELECTOR}），
 * 所以它现在只在「回合已结束」时存在，运行中状态一律走新锚点。
 */
export const STATUS_SELECTOR = '[data-turn-process] > span'

/**
 * 0.2.0-rc.1 起的**运行中**状态容器：转录区底部 RunningStatus 的
 * `<div class="…running" data-chat-running>`。
 *
 * 官方把运行中文案从回合过程按钮搬到这里，且回合结束时整个容器随 `running` 卸载
 * ⇒ 插件不再需要「终态交还」的兜底（旧锚点仍保留该逻辑）。
 */
export const RUNNING_SELECTOR = '[data-chat-running]'

/**
 * 0.2.0-rc.1 起 RunningStatus 用官方 primitives 的 `TextShimmer` 渲染文案，**两层承载不同**：
 *
 * ```html
 * <span class="_root" data-shimmer="true">
 *   <span class="_content"><span class="_text">深度求索中，用时 12s</span></span>   ← 真实层：文本节点
 *   <span class="_decoration" aria-hidden inert><span class="_sweep">
 *     <span class="_content _highlight"><span class="_text" data-shimmer-text="…"></span></span>
 *   </span></span>                                                              ← 扫光层：属性
 * </span>
 * ```
 *
 * 只有扫光层（aria-hidden、mask 扫光带、大部分时间不可见）带 `data-shimmer-text`
 * 属性 + CSS `.text[data-shimmer-text]::after { content: attr(…) }`；**用户实际看到的
 * 真实层是普通文本节点**（2026-09-29 用官方 `TextShimmer` 实渲染 dump 核实）。
 * 相邻那次事故就栽在这里：只按属性选元素 ⇒ 只改扫光层，主文案一字未变、界面看起来
 * 完全没生效（取证见 docs/lessons-history.md 同日「修正」小节）。
 */
export const SHIMMER_TEXT_ATTRIBUTE = 'data-shimmer-text'

/**
 * 状态**单位**的并集选择器：0.2.0 的 `[data-chat-running]` 容器 + 0.1.7 的回合过程按钮 label。
 *
 * 锚点必须是**容器/单位**而不是容器内的某个文案元素：0.2.0 里可见文案分两种承载
 * （真实层文本节点、扫光层属性，见 {@link SHIMMER_TEXT_ATTRIBUTE}），只认属性的选择器
 * 会漏掉用户实际看到的那一层。
 */
export const STATUS_TEXT_SELECTOR = `${RUNNING_SELECTOR}, ${STATUS_SELECTOR}`

/** The chat flow column carries this stable attribute. */
export const FLOW_SELECTOR = '[data-chat-flow]'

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
 * 读取一个状态元素当前的可见文案：TextShimmer 属性形态优先，回退首个文本节点。
 * 两种承载都不成立（官方又换了结构）时返回 null —— 调用方一律 no-op，绝不猜。
 */
export function readStatusText(el: Element): string | null {
  const attribute = el.getAttribute(SHIMMER_TEXT_ATTRIBUTE)
  if (attribute !== null) return attribute
  const first = el.firstChild
  if (first === null || first.nodeType !== Node.TEXT_NODE) return null
  return first.textContent ?? ''
}

/**
 * 命中官方运行中文案时返回**命中的候选原文**（调用方据此保留其后的后缀），未命中返回 null。
 *
 * 前缀语义是 0.1.7-alpha.1 的硬要求：官方把「用时」拼进了同一个文本节点
 * （`chat.deepDivingFor` → 「深度求索中，用时 12s」，每秒重渲染），
 * 原先的「精确相等」匹配会让插件在真实会话里静默失效。
 */
export function matchOfficialStatus(
  el: Element,
  officialTexts: readonly string[] = DEFAULT_OFFICIAL_STATUS_TEXTS,
): string | null {
  const raw = readStatusText(el)
  if (raw === null) return null
  const body = raw.trimStart()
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
 * official prefix**（「，用时 12s」时长后缀），and leaves other children untouched.
 * Returns false when the text is not one of the official originals (already patched,
 * or upstream changed) — no-op then.
 */
export function patchStatusText(
  el: Element,
  phrase: string,
  officialTexts: readonly string[] = DEFAULT_OFFICIAL_STATUS_TEXTS,
): boolean {
  const matched = matchOfficialStatus(el, officialTexts)
  if (matched === null) return false
  const raw = readStatusText(el)
  if (raw === null) return false
  writeStatusText(el, phrase, raw.trimStart().slice(matched.length))
  return true
}

/**
 * Write `phrase + suffix` into the element regardless of current text.
 * TextShimmer 属性形态直接改属性（真实层与扫光层各自调用，由调用方保证同步）；
 * 文本节点形态保留前导空白。
 */
function writeStatusText(el: Element, phrase: string, suffix: string): void {
  if (el.hasAttribute(SHIMMER_TEXT_ATTRIBUTE)) {
    el.setAttribute(SHIMMER_TEXT_ATTRIBUTE, phrase + suffix)
    return
  }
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
 * 回合结束后官方把 label 换成终态文案（只剩用时 / 已完成工作 / 已停止 / 处理失败）
 * **且不再重渲染** ⇒ 定时刷新与观察器都必须停手，否则短语永久残留。
 *
 * 0.2.0-rc.1：运行中状态搬到 `[data-chat-running]`（TextShimmer 渲染），文案**分两层
 * 承载**（真实层 = 文本节点、扫光层 = `data-shimmer-text` 属性）⇒ 观察器除了
 * childList/characterData 还必须听 `attributes`：React 每秒重渲染时，真实层走
 * characterData、扫光层走属性变更。容器拆卸即随回合结束，旧的「终态交还」逻辑只对
 * 遗留的回合过程按钮生效。
 */
export class StatusPatcher {
  private observer: MutationObserver | null = null
  private timer: ReturnType<typeof setInterval> | null = null
  /**
   * Phrase chosen per mounted **状态单位**, kept stable across React rewrites.
   * 单位 = 0.1.7 的 label span 自身 / 0.2.0 的 `[data-chat-running]` 容器：
   * 容器里真实层与扫光层是两个元素，按元素记录会让两层各抽一个短语、上屏重影。
   * **后缀不在这里记** —— 同一容器内各层后缀本就不同（真实层带「，用时 12s」、
   * aria-live 隐藏层只有裸「深度求索中」），一律按元素现读现算。
   */
  private readonly chosen = new WeakMap<Element, { phrase: string }>()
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
        if (record.type === 'attributes') {
          // 0.2.0：扫光层的文案在 data-shimmer-text 属性上，React 每秒重渲染走属性变更；
          // 真实层同时会被改写，那条走下面的 characterData 分支。
          if (record.target instanceof Element) this.handleStatusElement(record.target)
          continue
        }
        if (record.type === 'characterData') {
          const parent = record.target.parentElement
          if (parent !== null) this.handleStatusElement(parent)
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
      attributes: true,
      attributeFilter: [SHIMMER_TEXT_ATTRIBUTE],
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

  /** 状态单位：0.2.0 的 `[data-chat-running]` 容器，或旧形态的 label span 自身。 */
  private unitOf(el: Element): Element {
    return el.closest(RUNNING_SELECTOR) ?? el
  }

  /**
   * 单位内承载状态文案的元素 —— **两种承载都要收**（缺一层就等于只改了看不见的那半）：
   * - **属性形态**：TextShimmer 的扫光层，文案在 `data-shimmer-text` 属性上；
   * - **文本形态**：TextShimmer 的**真实层**（用户实际看到的那一层）、RunningStatus 的
   *   aria-live 隐藏层，以及 0.1.7 旧锚点的 label span —— 判据是「首个子节点是非空文本」。
   */
  private textsOf(unit: Element): Element[] {
    const texts: Element[] = []
    const consider = (node: Element): void => {
      if (node.hasAttribute(SHIMMER_TEXT_ATTRIBUTE)) {
        texts.push(node)
        return
      }
      const first = node.firstChild
      if (
        first !== null &&
        first.nodeType === Node.TEXT_NODE &&
        (first.textContent ?? '').trim() !== ''
      ) {
        texts.push(node)
      }
    }
    consider(unit)
    unit.querySelectorAll('*').forEach(consider)
    return texts.length > 0 ? texts : [unit]
  }

  /** 把一批状态单位去重后逐个修补（一个单位在 DOM 里可能有多个文案元素）。 */
  private patchUnits(scope: ParentNode): void {
    const seen = new Set<Element>()
    scope.querySelectorAll(STATUS_TEXT_SELECTOR).forEach((el) => {
      const unit = this.unitOf(el)
      if (seen.has(unit)) return
      seen.add(unit)
      this.tryPatch(unit)
    })
  }

  /** 观察到的元素落在状态区域内才处理（flow 之外的同名节点不碰）。 */
  private handleStatusElement(el: Element): void {
    if (el.closest(FLOW_SELECTOR) === null) return
    this.tryPatch(el)
  }

  private patchExisting(): void {
    const flow = this.root.querySelector(FLOW_SELECTOR)
    if (flow === null) return
    this.patchUnits(flow)
  }

  private handleSubtree(root: Element): void {
    const flow = root.matches(FLOW_SELECTOR)
      ? root
      : (root.closest(FLOW_SELECTOR) ?? root.querySelector(FLOW_SELECTOR))
    if (flow === null) return
    this.patchUnits(flow)
  }

  private tryPatch(el: Element): void {
    const unit = this.unitOf(el)
    const official = this.getOfficialTexts()
    const nodes = this.textsOf(unit)
    // 单位里**任一**文案元素仍显示官方运行中文案才动手。全都不命中时一律不改写，三种
    // 情况都落在这里：① 我们自己刚写进去的短语（那次写入同样触发属性/文本变更）；
    // ② 旧锚点上回合结束后官方换上的终态文案（「用时 12s」/「已完成工作」/「已停止」/
    // 「处理失败」）—— 官方此后不再重渲染，改写会让短语永久残留；③ 单位里与状态无关
    // 的文本（如扫光的装饰层之外的自有文案）。
    if (!nodes.some((node) => matchOfficialStatus(node, official) !== null)) return
    const config = this.getConfig()
    if (!config.enabled || config.phrases.length === 0) return
    let phrase = this.chosen.get(unit)?.phrase
    if (phrase === undefined) {
      const pick = pickPhrase(config.phrases, this.lastIndex)
      this.lastIndex = pick.index
      phrase = pick.phrase
      // 新一轮任务开始（单位首次挂载）：从此刻起计时，轮中每 interval 秒刷新。
      this.lastRefreshAt = Date.now()
    }
    this.chosen.set(unit, { phrase })
    this.writeUnit(unit, phrase)
  }

  /**
   * 把短语写进单位内**每一个**承载官方文案的元素：真实层（文本节点）与扫光层（属性）
   * 必须逐字一致，否则上屏重影。**每层各留各的后缀** —— 真实层是「深度求索中，用时 12s」、
   * aria-live 隐藏层只有裸「深度求索中」，共用一个后缀会把时长写到不该有的地方。
   */
  private writeUnit(unit: Element, phrase: string, previous?: string): void {
    const official = this.getOfficialTexts()
    for (const node of this.textsOf(unit)) {
      const raw = readStatusText(node)
      if (raw === null) continue
      const body = raw.trimStart()
      const matched = matchOfficialStatus(node, official)
      if (matched !== null) {
        // 官方前缀之后的一切都原样保留：「，用时 12s」（每秒都在变）或其他后缀。
        writeStatusText(node, phrase, body.slice(matched.length))
        continue
      }
      // 本插件上一轮写入的短语（定时刷新路径）：只换短语，时长后缀照旧。
      if (previous !== undefined && previous !== phrase && body.startsWith(previous)) {
        writeStatusText(node, phrase, body.slice(previous.length))
      }
    }
  }

  /** Mid-turn refresh: force a new phrase on every status unit this patcher
   * took over at mount. Scoping to `chosen` keeps the no-repeat chain from
   * being consumed by unrelated elements (other sessions, stale DOM), which
   * could make the target unit pick the same phrase it already shows. */
  private tick(): void {
    const config = this.getConfig()
    if (!config.enabled || config.phrases.length === 0 || config.refreshInterval <= 0) return
    const now = Date.now()
    if (now - this.lastRefreshAt < config.refreshInterval * 1000) return
    const seen = new Set<Element>()
    this.root.querySelectorAll(STATUS_TEXT_SELECTOR).forEach((el) => {
      const unit = this.unitOf(el)
      if (seen.has(unit)) return
      seen.add(unit)
      const own = this.chosen.get(unit)
      if (own === undefined) return
      // 旧锚点回合结束时官方把整段 label 换成终态文案，此后不再重渲染 —— 必须交还官方
      // 文案并停止跟踪，否则定时刷新会把短语写回去、永久残留（用户实测的 bug）。
      // 0.2.0 的新锚点随回合卸载，此判据只对遗留的回合过程按钮生效。
      if (!this.isRunning(unit, own.phrase)) {
        this.chosen.delete(unit)
        return
      }
      this.forcePatch(unit)
    })
    this.lastRefreshAt = now
  }

  /**
   * 单位当前是否仍处于「运行中」：官方刚写的运行中文案（React 每秒重渲染会把
   * 我们的短语冲掉，observer 再重补），或本插件上次写入的短语仍在（官方尚未改写）。
   * 两者都不是 ⇒ 旧锚点上官方已进入终态（用时统计 / 已完成工作 / 已停止 / 处理失败）。
   */
  private isRunning(unit: Element, phrase: string): boolean {
    const official = this.getOfficialTexts()
    return this.textsOf(unit).some((node) => {
      if (matchOfficialStatus(node, official) !== null) return true
      return (readStatusText(node) ?? '').trimStart().startsWith(phrase)
    })
  }

  /** Unconditionally pick a fresh phrase for the unit (mount path stays in tryPatch). */
  private forcePatch(unit: Element): void {
    const config = this.getConfig()
    if (!config.enabled || config.phrases.length === 0) return
    const pick = pickPhrase(config.phrases, this.lastIndex)
    this.lastIndex = pick.index
    const previous = this.chosen.get(unit)?.phrase
    this.chosen.set(unit, { phrase: pick.phrase })
    this.writeUnit(unit, pick.phrase, previous)
  }
}
