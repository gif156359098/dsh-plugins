export const FLOW_SELECTOR = '[data-chat-flow]'
/** 官方滚动容器契约：column-host 布局（外层统一滚动）时挂在 ChatView 外层容器上，
    与官方 scrollerOf()（closest('[data-conversation-scroll]') ?? self）同构。 */
export const SCROLLPORT_SELECTOR = '[data-conversation-scroll]'
export const MOUNT_ATTR = 'data-dsh-chat-timeline'

export interface SessionLocations {
  flow: HTMLElement
  scrollport: HTMLElement
}

/** key → anchorSeq 解析器（快照 chat 视图的节点映射；一次解析供整轮 collectRows 复用）。 */
export type SeqResolver = { get(key: string): { anchorSeq: number } | undefined } | null

export interface TimelineDom {
  locate(): SessionLocations | null
  mountHost(): HTMLElement | null
  unmountHost(): void
  /** 收集用户行：seqOf 为一次解析的 key→anchorSeq 映射（避免每行重复走快照链）。 */
  collectRows(seqOf: SeqResolver): { seq: number; element: HTMLElement }[]
  /** 滚动到行顶：行内容偏移 = rect 差值 + 当前滚动量（官方 flowTop 同款，模式无关）。 */
  scrollToRow(row: HTMLElement, smooth: boolean): void
  prefersReducedMotion(): boolean
}

/**
 * DOM 门面：定位官方聊天结构（flow → scrollport，直接父级链或 column-host
 * 外层容器），管理 rail 挂载点（带 MOUNT_ATTR 标记，幂等），采集用户行锚点。
 * 定位缓存 + 断连重解析（参照 dsh-turn-fold 的 createFoldDom）。
 */
export function createTimelineDom(root: Document, reducedMotion?: () => boolean): TimelineDom {
  let cached: SessionLocations | null = null

  const locate = (): SessionLocations | null => {
    if (cached !== null && cached.scrollport.isConnected) return cached
    cached = null
    const all = Array.from(root.querySelectorAll<HTMLElement>(FLOW_SELECTOR))
    // 优先可见的会话流（offsetParent 非空）；jsdom 无布局时退化为第一个。
    const flow = all.find((c) => c.offsetParent !== null) ?? all[0] ?? null
    if (flow === null) return null
    // 官方 scrollerOf 同款：flow 在 data-conversation-scroll 容器内时由外层
    // 滚动（ChatView.scroll overflow: visible，其 clientHeight=内容高度），
    // 否则滚动容器就是 flow 的直接父级。
    const scrollport = flow.closest<HTMLElement>(SCROLLPORT_SELECTOR) ?? flow.parentElement ?? null
    if (scrollport === null) return null
    cached = { flow, scrollport }
    return cached
  }

  const mountHost = (): HTMLElement | null => {
    if (locate() === null) return null
    const existing = root.body.querySelector<HTMLElement>('[' + MOUNT_ATTR + ']')
    if (existing !== null) return existing
    const el = root.createElement('div')
    el.setAttribute(MOUNT_ATTR, '')
    // portal 到 body 顶层：rail 以 fixed 悬浮于视口（containing block =
    // 视口），完全脱离聊天区 DOM/流/层叠上下文，不被任何 UI 节点排挤或
    // 遮挡；位置由 wiring 实时测量 scrollport rect 计算。
    root.body.appendChild(el)
    return el
  }

  const unmountHost = (): void => {
    root.body.querySelector('[' + MOUNT_ATTR + ']')?.remove()
  }

  const collectRows = (seqOf: SeqResolver): { seq: number; element: HTMLElement }[] => {
    const loc = locate()
    if (loc === null || seqOf === null) return []
    const out: { seq: number; element: HTMLElement }[] = []
    for (const child of Array.from(loc.flow.children)) {
      const el = child as HTMLElement
      const kind = el.getAttribute('data-chat-flow-kind')
      if (kind !== 'user' && kind !== 'steering') continue
      const key = el.getAttribute('data-chat-flow-key')
      if (key === null) continue
      const entry = seqOf.get(key)
      if (entry === undefined) continue
      out.push({ seq: entry.anchorSeq, element: el })
    }
    return out
  }

  return {
    locate,
    mountHost,
    unmountHost,
    collectRows,
    scrollToRow(row, smooth) {
      const loc = locate()
      if (loc === null) return
      const top =
        row.getBoundingClientRect().top -
        loc.scrollport.getBoundingClientRect().top +
        loc.scrollport.scrollTop
      loc.scrollport.scrollTo({ top, behavior: smooth ? 'smooth' : 'auto' })
    },
    prefersReducedMotion() {
      if (reducedMotion !== undefined) return reducedMotion()
      try {
        return root.defaultView?.matchMedia('(prefers-reduced-motion: reduce)').matches ?? false
      } catch {
        return false
      }
    },
  }
}
