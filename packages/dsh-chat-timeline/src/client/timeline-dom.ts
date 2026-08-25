export const FLOW_SELECTOR = '[data-chat-flow]'
export const MOUNT_ATTR = 'data-dsh-chat-timeline'

export interface SessionLocations {
  flow: HTMLElement
  scrollport: HTMLElement
  host: HTMLElement
}

export interface TimelineDom {
  locate(): SessionLocations | null
  mountHost(): HTMLElement | null
  unmountHost(): void
  collectRows(resolveSeq: (key: string) => number | null): { seq: number; element: HTMLElement }[]
  rowTopOf(row: HTMLElement): number
  scrollToTop(top: number, smooth: boolean): void
  prefersReducedMotion(): boolean
}

/**
 * DOM 门面：定位官方聊天结构（flow → scrollport → host，直接父级链），
 * 管理 rail 挂载点（带 MOUNT_ATTR 标记，幂等），采集用户行锚点。
 * 定位缓存 + 断连重解析（参照 dsh-turn-fold 的 createFoldDom）。
 */
export function createTimelineDom(root: Document, reducedMotion?: () => boolean): TimelineDom {
  let cached: SessionLocations | null = null

  const locate = (): SessionLocations | null => {
    if (cached !== null && cached.host.isConnected) return cached
    cached = null
    const all = Array.from(root.querySelectorAll<HTMLElement>(FLOW_SELECTOR))
    // 优先可见的会话流（offsetParent 非空）；jsdom 无布局时退化为第一个。
    const flow = all.find((c) => c.offsetParent !== null) ?? all[0] ?? null
    if (flow === null) return null
    const scrollport = flow.parentElement
    const host = scrollport?.parentElement ?? null
    if (scrollport === null || host === null) return null
    cached = { flow, scrollport, host }
    return cached
  }

  const mountHost = (): HTMLElement | null => {
    const loc = locate()
    if (loc === null) return null
    const existing = loc.host.querySelector<HTMLElement>('[' + MOUNT_ATTR + ']')
    if (existing !== null) return existing
    const el = root.createElement('div')
    el.setAttribute(MOUNT_ATTR, '')
    loc.host.appendChild(el)
    return el
  }

  const unmountHost = (): void => {
    const loc = locate()
    if (loc === null) return
    loc.host.querySelector('[' + MOUNT_ATTR + ']')?.remove()
  }

  const collectRows = (
    resolveSeq: (key: string) => number | null,
  ): { seq: number; element: HTMLElement }[] => {
    const loc = locate()
    if (loc === null) return []
    const out: { seq: number; element: HTMLElement }[] = []
    for (const child of Array.from(loc.flow.children)) {
      const el = child as HTMLElement
      const kind = el.getAttribute('data-chat-flow-kind')
      if (kind !== 'user' && kind !== 'steering') continue
      const key = el.getAttribute('data-chat-flow-key')
      if (key === null) continue
      const seq = resolveSeq(key)
      if (seq === null) continue
      out.push({ seq, element: el })
    }
    return out
  }

  return {
    locate,
    mountHost,
    unmountHost,
    collectRows,
    rowTopOf(row) {
      return (row as HTMLElement).offsetTop
    },
    scrollToTop(top, smooth) {
      const loc = locate()
      if (loc === null) return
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
