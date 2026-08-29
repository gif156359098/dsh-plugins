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
  /** 当前挂载点元素（mountHost 创建；unmountHost 移除；脱离文档后失效重建）。 */
  let host: HTMLElement | null = null

  const locate = (): SessionLocations | null => {
    // 缓存失效需同时检查 flow 与 scrollport 均在文档中：官方切换
    // 「对话/轨迹/记忆」view 时 ChatView 整体卸载、flow 脱离 DOM（scrollport
    // 仍连接）——只查 scrollport 会一直命中旧 flow，挂载点反复挂到 detached
    // 子树，切回对话后无法重建。
    if (cached !== null && cached.flow.isConnected && cached.scrollport.isConnected) {
      return cached
    }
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
    const loc = locate()
    if (loc === null) return null
    // 已挂载且仍挂在当前 flow 下：幂等复用（防重复 createRoot）。
    if (host !== null && host.isConnected && host.parentElement === loc.flow) return host
    // flow 内残留挂载点（上一轮 teardown 遗漏等）：接管复用。
    const existing = loc.flow.querySelector<HTMLElement>('[' + MOUNT_ATTR + ']')
    if (existing !== null) {
      host = existing
      return host
    }
    const el = root.createElement('div')
    el.setAttribute(MOUNT_ATTR, '')
    // 挂载到对话输出容器（[data-chat-flow]）内部末尾：官方按当前 view 插槽
    // 条件渲染 ChatView（ConversationSession 的 renderSlot only:active.id），
    // 切换「对话/轨迹/记忆」type 标签时 flow 随 ChatView 整体卸载——挂载点
    // 跟随消失，rail 自动隐藏；切回对话后 flow 重建，由 wiring 看护轮询
    // 重新挂载。挂载点自身仍是 position: fixed（containing block = 视口，
    // flow 及祖先均无 transform/filter，定位与 body 顶层挂载完全一致），
    // 脱离正常流/层叠上下文，不影响 flow 的 flex 布局与 collectRows 遍历
    //（无 data-chat-flow-kind 属性，被行采集跳过）。
    loc.flow.appendChild(el)
    host = el
    return host
  }

  const unmountHost = (): void => {
    if (host !== null && host.isConnected) host.remove()
    host = null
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
