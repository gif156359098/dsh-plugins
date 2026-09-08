import styles from './menu-item.module.css'

export interface MenuInjectorDeps {
  readonly root: Document
  readonly localeHelpers: {
    isSessionAria(value: string): boolean
    isWorkspaceAria(value: string): boolean
    sessionNameOf(value: string): string
    workspaceNameOf(value: string): string
    /** 官方相对时间文案（会话行匹配辅助）。 */
    timeLabel(updatedAt: number, now: number): string
  }
  readonly sessions: {
    getSnapshot(): {
      byId: Record<
        string,
        { id: string; displayTitle: string; running: boolean; blank: boolean; updatedAt: number }
      >
    }
  }
  readonly workspaces: {
    getSnapshot(): {
      items: { workspaceId: string; title: string; sessionIds: string[] }[]
    }
  }
  readonly labels: { aiRename: string; clearWorkspace: string }
  onAiRename(sessionId: string): void
  onClearWorkspace(workspaceId: string): void
}

interface AnchorState {
  readonly kind: 'session' | 'workspace'
  readonly name: string
  readonly anchor: HTMLElement | null
}

const REFRESH_SVG =
  '<svg width="16" height="16" viewBox="0 0 16 16" fill="none" xmlns="http://www.w3.org/2000/svg"><path d="M7.92136 0.349152C10.3744 0.349234 12.5564 1.5052 13.9557 3.29894L15.1281 2.12759C15.3303 1.92546 15.6767 2.06943 15.6767 2.35538V5.53923C15.6766 5.71626 15.5329 5.85976 15.3559 5.86002H12.171C11.8854 5.8597 11.7426 5.51465 11.9443 5.31249L12.9641 4.29056C11.8237 2.74305 9.98908 1.74106 7.92136 1.74097C4.46436 1.74097 1.66233 4.543 1.66233 8C1.66233 11.457 4.46436 14.259 7.92136 14.259C11.3782 14.2589 14.1804 11.4569 14.1804 8H15.5722C15.5722 12.2251 12.1465 15.6507 7.92136 15.6508C3.69614 15.6508 0.270508 12.2252 0.270508 8C0.270508 3.77478 3.69614 0.349152 7.92136 0.349152Z" fill="currentColor"/></svg>'
const TRASH_SVG =
  '<svg width="16" height="16" viewBox="0 0 16 16" fill="none" xmlns="http://www.w3.org/2000/svg"><path d="M14.4782 4.84067L14.2138 10.1152C14.1102 12.1872 14.067 13.0115 13.3866 13.9607C13.1044 14.3546 12.7498 14.6912 12.3424 14.9535C11.8239 15.2872 11.2415 15.4316 10.5585 15.4998C9.88727 15.5668 9.04946 15.5656 7.99998 15.5656C6.95051 15.5656 6.1127 15.5668 5.44142 15.4998C4.75851 15.4316 4.17602 15.2872 3.65753 14.9535C3.25012 14.6912 2.89559 14.3546 2.61332 13.9607C1.93296 13.0115 1.88979 12.1872 1.78619 10.1152L1.52179 4.84067L2.89006 4.77277L3.15343 10.0463C3.26221 12.2218 3.32452 12.6015 3.72646 13.1624C3.90825 13.4161 4.13686 13.6334 4.39927 13.8023C4.66204 13.9714 5.00263 14.0792 5.57825 14.1367C6.16562 14.1953 6.92298 14.1963 7.99998 14.1963C9.07699 14.1963 9.83434 14.1953 10.4217 14.1367C10.9973 14.0792 11.3379 13.9714 11.6007 13.8023C11.8631 13.6334 12.0917 13.4161 12.2735 13.1624C12.6755 12.6015 12.7378 12.2218 12.8465 10.0463L13.1099 4.77277L14.4782 4.84067ZM5.43011 6.22849H6.7994V11.3909H5.43011V6.22849ZM9.20056 6.22849H10.5699V11.3909H9.20056V6.22849Z" fill="currentColor"/></svg>'

/**
 * 官方三点菜单 DOM 注入器。
 *
 * 工作机制（设计文档 §3.2/§4.1）：
 * 1. pointerdown 捕获锚定：记录最近点击的官方行菜单按钮（按 aria-label 官方字典值识别）
 *    与显示名；锚定所开菜单的 role=menu 节点被移除（React 关闭菜单）时锚定即失效，
 *    键盘路径（Tab+Enter，无 pointerdown）打开的其他行菜单不会拿到残留锚定（防跨行误注入）；
 * 2. MutationObserver 等 portal 列表（div[role=menu]）出现，rAF 后向 viewport 注入
 *    本插件菜单项（原生 button[role=menuitem]，样式镜像官方）；
 * 3. 点击走原生事件（官方 React onSelect 白名单不感知），动作后冒充 Escape 关闭菜单；
 * 4. 任何结构校验失败 → 本次不注入（功能静默降级，官方菜单不受影响）。
 */
export function createMenuInjector(deps: MenuInjectorDeps) {
  const { root } = deps
  let anchor: AnchorState | null = null
  /** 当前锚定下最近打开（rAF 注入目标）的菜单节点：仅当该节点本体被移除才清锚定。 */
  let openMenu: HTMLElement | null = null
  let observer: MutationObserver | null = null
  let started = false
  let disposed = false

  /** 菜单节点宽松查找：新增节点可能是 portal wrapper（无 role），其内部才是 role=menu。 */
  function findMenu(node: HTMLElement): HTMLElement | null {
    if (node.tagName !== 'DIV') return null // 菜单是 div；span/文本等无需扫描
    if (node.getAttribute('role') === 'menu') return node
    // 不依赖官方类名（不同版本 hash/结构不同）：仅当 wrapper 是短小容器时才查子树，
    // 避免对大型子树（如对话区）做 querySelector 扫描
    if (node.childElementCount > 3) return null
    const inner = node.querySelector('[role="menu"]')
    return inner instanceof HTMLElement ? inner : null
  }
  /** 会话行 id 唯一性解析：displayTitle → 候选；>1 时用行内 time 文本辅助。 */
  function resolveSessionId(name: string, row: HTMLElement | null): string | undefined {
    const byId = deps.sessions.getSnapshot().byId
    const candidates = Object.values(byId).filter((s) => s.displayTitle === name)
    if (candidates.length === 1) {
      return candidates[0].id
    }
    if (candidates.length > 1 && row !== null) {
      // tsconfig lib 不含 DOM.Iterable：NodeList 无 [Symbol.iterator]，用 Array.from 包装
      const nodes = Array.from(row.querySelectorAll<HTMLSpanElement>('span'))
      let timeText = ''
      for (const n of nodes) {
        const t = n.textContent?.trim() ?? ''
        if (!/^\d+/.test(t) && t !== '') timeText = t // 取含单位的时间文本
        if (/刚刚|min|\u5206/.test(t)) {
          timeText = t
          break
        }
      }
      const now = Date.now()
      if (timeText !== '') {
        const matched = candidates.filter(
          (s) => deps.localeHelpers.timeLabel(s.updatedAt, now) === timeText,
        )
        if (matched.length === 1) return matched[0].id
      }
    }
    console.warn('[dsh-session-tools] 无法唯一解析会话行目标，跳过菜单注入:', name)
    return undefined
  }

  /** 工作区行 id 唯一性解析。 */
  function resolveWorkspaceId(name: string): string | undefined {
    const items = deps.workspaces.getSnapshot().items
    const candidates = items.filter((w) => w.title === name)
    if (candidates.length === 1) {
      return candidates[0].workspaceId
    }
    if (candidates.length !== 1) {
      console.warn('[dsh-session-tools] 无法唯一解析工作区行目标，跳过菜单注入:', name)
      return undefined
    }
    return candidates[0].workspaceId
  }

  /** 向已打开的菜单列表注入对应菜单项；成功返回 true。 */
  function injectInto(menu: HTMLElement): boolean {
    if (anchor === null || menu.querySelector('[data-dst-injected]') !== null) return false
    // 残留锚定兜底：官方复用行 DOM 时锚定按钮可能已断连（onMutations 的 removedNodes
    // 只清 role=menu 本体移除），菜单节点仍在/被复用时会带着断连锚定走到注入——放弃注入。
    if (anchor.anchor !== null && !anchor.anchor.isConnected) return false
    const viewport = menu.querySelector('[role="presentation"]')
    if (viewport === null) return false
    if (viewport.querySelector('button[role="menuitem"]') === null) return false

    const row =
      anchor.anchor !== null
        ? (anchor.anchor.closest('[role="treeitem"]') as HTMLElement | null)
        : null
    const button = root.createElement('button')
    button.type = 'button'
    button.setAttribute('role', 'menuitem')
    button.setAttribute('data-dst-injected', 'true')

    if (anchor.kind === 'session') {
      const id = resolveSessionId(anchor.name, row)
      if (id === undefined) return false
      const summary = deps.sessions.getSnapshot().byId[id]
      const disabled = summary?.running === true || summary?.blank === true
      button.className = styles.item
      button.disabled = disabled
      const icon = root.createElement('span')
      icon.className = styles.icon
      icon.innerHTML = REFRESH_SVG
      const label = root.createElement('span')
      label.className = styles.label
      label.textContent = deps.labels.aiRename
      button.append(icon, label)
      button.addEventListener('click', (e) => {
        e.preventDefault()
        e.stopPropagation()
        menu.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))
        deps.onAiRename(id)
      })
    } else {
      const id = resolveWorkspaceId(anchor.name)
      if (id === undefined) return false
      const item = deps.workspaces.getSnapshot().items.find((w) => w.workspaceId === id)
      const running = (item?.sessionIds ?? []).some(
        (sid) => deps.sessions.getSnapshot().byId[sid]?.running === true,
      )
      button.className = styles.item + ' ' + styles.danger
      button.disabled = running
      const icon = root.createElement('span')
      icon.className = styles.icon
      icon.innerHTML = TRASH_SVG
      const label = root.createElement('span')
      label.className = styles.label
      label.textContent = deps.labels.clearWorkspace
      button.append(icon, label)
      button.addEventListener('click', (e) => {
        e.preventDefault()
        e.stopPropagation()
        menu.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))
        deps.onClearWorkspace(id)
      })
    }
    viewport.appendChild(button)
    return true
  }

  /** 锚定尝试：pointerdown/click 共用（鼠标点击与键盘 Enter 均会派发 click；click 捕获先于 React 菜单提交）。 */
  function tryAnchor(btn: HTMLElement | null): void {
    if (btn === null) return
    const label = btn.getAttribute('aria-label') as string | null
    if (label === null) return
    if (deps.localeHelpers.isSessionAria(label)) {
      anchor = { kind: 'session', name: deps.localeHelpers.sessionNameOf(label), anchor: btn }
      openMenu = null // 新锚定：旧菜单的移除不再影响本锚定
    } else if (deps.localeHelpers.isWorkspaceAria(label)) {
      anchor = { kind: 'workspace', name: deps.localeHelpers.workspaceNameOf(label), anchor: btn }
      openMenu = null
    }
  }

  function onPointerDown(e: Event): void {
    const target = e.target
    if (!(target instanceof HTMLElement)) return
    tryAnchor(target.closest('button'))
  }

  function onClick(e: Event): void {
    const target = e.target
    if (!(target instanceof HTMLElement)) return
    tryAnchor(target.closest('button'))
  }

  /** rAF 后执行注入尝试；官方菜单打开动画期间结构未就绪时按 200/400/600ms 重试（最多 4 次）。
   * 以 menu.isConnected 与注入成功作为停止条件；失败原因由 injectInto 打日志。 */
  function scheduleInject(menu: HTMLElement): void {
    let tries = 0
    const attempt = (): void => {
      if (disposed) return
      tries++
      const ok = injectInto(menu)
      if (!ok && tries < 4 && menu.isConnected) {
        setTimeout(attempt, 200 * tries)
      }
    }
    requestAnimationFrame(attempt)
  }

  function onMutations(mutations: MutationRecord[]): void {
    if (disposed) return
    // 快速路径：菜单 portal 挂载在 body 顶层（实测），菜单内部变更 target=menu。
    // 其余变更（AI 流式输出等高频 DOM 增删）与本插件无关，零成本跳过，
    // 避免 MutationObserver 回调里遍历/扫描巨大批次。
    let relevant: MutationRecord[] | null = null
    for (const m of mutations) {
      if (m.target === root.body) {
        ;(relevant ??= []).push(m)
        continue
      }
      if (m.target instanceof HTMLElement && m.target.getAttribute('role') === 'menu') {
        ;(relevant ??= []).push(m)
      }
    }
    if (relevant === null || relevant.length === 0) return
    if (anchor === null) {
      const act = root.activeElement
      if (act instanceof HTMLElement) tryAnchor(act.closest('button'))
    }
    // 第一遍：role=menu 节点本体被移除（React 关闭菜单/卸载 portal）→ 锚定失效，防止键盘
    // 路径打开下一行菜单时把上一行的「AI 重命名」/「清空会话」误注入到错误目标。
    // 仅当被移除的是当前锚定下打开的那个菜单（openMenu）才清：同一菜单打开期间的其他
    // childList 变更（官方项渲染/内部增删）不清；pointerdown 已换锚到新行后，旧菜单的
    // 迟到移除也不得误杀新锚定（React 批量提交时 A 关 B 开同批到达的场景）。
    for (const m of relevant) {
      m.removedNodes.forEach((node) => {
        if (!(node instanceof HTMLElement) || node.getAttribute('role') !== 'menu') return
        if (node === openMenu) {
          anchor = null
          openMenu = null
        }
      })
    }
    if (anchor === null) return
    for (const m of relevant) {
      // NodeList 无 [Symbol.iterator]（lib 缺 DOM.Iterable）：用声明的 forEach
      m.addedNodes.forEach((node) => {
        if (!(node instanceof HTMLElement)) return
        const menu = findMenu(node)
        if (menu === null) return
        openMenu = menu
        scheduleInject(menu)
      })
      // 已打开菜单的内部 childList 变更同样触发一次注入尝试：官方项晚渲染时可补注，
      // 已注入菜单的二次变更由 data-dst-injected 守卫去重。
      const target = m.target
      if (target instanceof HTMLElement) {
        const menu = findMenu(target)
        if (menu !== null && menu !== openMenu) {
          openMenu = menu
          scheduleInject(menu)
        } else if (menu !== null) {
          scheduleInject(menu)
        }
      }
    }
  }

  return {
    start(): void {
      if (started) return
      started = true
      root.addEventListener('pointerdown', onPointerDown, true)
      root.addEventListener('click', onClick, true)
      observer = new MutationObserver(onMutations)
      observer.observe(root.body, { childList: true, subtree: true })
    },
    dispose(): void {
      if (disposed) return
      disposed = true
      root.removeEventListener('pointerdown', onPointerDown, true)
      root.removeEventListener('click', onClick, true)
      observer?.disconnect()
      observer = null
      anchor = null
      openMenu = null
    },
  }
}
