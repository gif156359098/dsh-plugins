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

/**
 * 官方 IconListPenOutline16（dsh-client-ui-primitives，逐字镜像）。
 * 「AI 重命名」是"对当前会话内容重写标题"，与官方「重命名」同类但语义不同：
 * 官方重命名=手写铅笔（IconEditOutline16），本项=文档列表+笔，可与之并排而不混淆。
 */
const LIST_PEN_SVG =
  '<svg width="16" height="16" viewBox="0 0 16 16" fill="none" xmlns="http://www.w3.org/2000/svg"><path d="M10.8239 3.54733V4.78443H4.63437V3.54733H10.8239Z" fill="currentColor"/><path d="M10.8239 6.12629V7.36338H4.63437V6.12629H10.8239Z" fill="currentColor"/><path d="M9.073 8.70524V9.94234H4.63437V8.70524H9.073Z" fill="currentColor"/><path d="M9.13321 0.573526C10.0076 0.573525 10.7179 0.572522 11.285 0.63397C11.8645 0.696791 12.3743 0.831648 12.8193 1.1548C13.0776 1.34246 13.3056 1.57047 13.4933 1.82875C13.8164 2.2737 13.9513 2.7836 14.0141 3.36303C14.0755 3.93015 14.0745 4.64049 14.0745 5.51485V6.1757L12.7327 7.5629V5.51485C12.7327 4.61092 12.732 3.9862 12.6803 3.5081C12.6298 3.0427 12.5379 2.79497 12.4083 2.61654C12.3033 2.47211 12.176 2.34472 12.0315 2.23977C11.8531 2.11016 11.6054 2.01823 11.14 1.96777C10.6618 1.91601 10.0372 1.91539 9.13321 1.91539H6.32658C5.42262 1.91539 4.79796 1.91604 4.31983 1.96777C3.85451 2.01819 3.60672 2.11029 3.42827 2.23977C3.28392 2.34465 3.15643 2.47223 3.0515 2.61654C2.9219 2.79496 2.82997 3.04274 2.7795 3.5081C2.72774 3.9862 2.72712 4.61092 2.72712 5.51485V10.023C2.72712 10.9273 2.72773 11.5525 2.7795 12.0307C2.82992 12.4959 2.92205 12.7429 3.0515 12.9213C3.15645 13.0657 3.28384 13.1931 3.42827 13.2981C3.60676 13.4277 3.85408 13.5206 4.31983 13.5711C4.79797 13.6228 5.42259 13.6234 6.32658 13.6234H6.87057L5.57707 14.9593C5.03527 14.9556 4.57031 14.9467 4.17476 14.9039C3.59508 14.841 3.08558 14.7063 2.64048 14.383C2.38215 14.1953 2.15422 13.9684 1.96653 13.7101C1.64319 13.2649 1.50851 12.7546 1.4457 12.1748C1.38432 11.6076 1.38525 10.8974 1.38525 10.023V5.51485C1.38525 4.64049 1.38426 3.93015 1.4457 3.36303C1.50853 2.78363 1.64341 2.27368 1.96653 1.82875C2.15417 1.57059 2.38228 1.34239 2.64048 1.1548C3.08544 0.831805 3.59533 0.696762 4.17476 0.63397C4.74193 0.572552 5.45218 0.573525 6.32658 0.573526H9.13321Z" fill="currentColor"/><path d="M14.2193 14.9553H10.0124L11.3744 13.6134H14.2193V14.9553Z" fill="currentColor"/><path d="M8.24493 13.3711L7.49015 14.8806C7.40148 15.058 7.58961 15.2461 7.76695 15.1574L9.27651 14.4027L14.6147 9.09934L13.5832 8.06775L8.24493 13.3711Z" fill="currentColor"/></svg>'
/**
 * 官方 IconEditOutline16（官方「重命名」菜单项的图标，逐字镜像）。
 * 仅用于**识别**官方重命名项以确定插入位置，不参与渲染（本插件项的图标是 LIST_PEN_SVG）；
 * 用图标 path 而非文案匹配：path 与 i18n 无关，中英文界面都稳定。
 */
const OFFICIAL_RENAME_ICON_PATH =
  'M9.94076 1.34942C10.7047 0.90231 11.6503 0.902415 12.4143 1.34942C12.7061 1.52015 12.9688 1.79118 13.3104 2.13284C13.6521 2.47448 13.9231 2.73721 14.0939 3.02894C14.5408 3.79294 14.5409 4.73856 14.0939 5.50251C13.9231 5.79415 13.652 6.05704 13.3104 6.39861L6.65932 13.0497C6.28068 13.4284 6.00695 13.7108 5.66543 13.9097C5.32391 14.1085 4.94315 14.2074 4.42705 14.3498L3.24394 14.6761C2.77527 14.8054 2.34538 14.9262 2.00131 14.9684C1.65196 15.0112 1.17964 15.0013 0.810764 14.6325C0.441921 14.2637 0.432107 13.7913 0.47486 13.442C0.517035 13.0979 0.6379 12.668 0.767181 12.1993L1.09352 11.0162C1.23588 10.5001 1.33481 10.1193 1.5336 9.77784C1.7325 9.43632 2.0149 9.1626 2.39355 8.78395L9.04466 2.13284C9.38625 1.79126 9.64911 1.52016 9.94076 1.34942ZM15.5427 14.8398H7.55223L8.96707 13.425H15.5427V14.8398ZM3.39382 9.78422C2.965 10.213 2.84244 10.3436 2.75709 10.49C2.67183 10.6366 2.61862 10.8079 2.45733 11.3925L2.13099 12.5756C2.00183 13.0439 1.92194 13.3419 1.88863 13.5536C2.10041 13.5204 2.39872 13.4416 2.86764 13.3123L4.05075 12.9859C4.63544 12.8246 4.80669 12.7715 4.95323 12.6862C5.09968 12.6008 5.23022 12.4783 5.65905 12.0494L10.721 6.98644L8.45577 4.72121L3.39382 9.78422ZM11.7 2.57079C11.3774 2.38198 10.9777 2.38198 10.6551 2.57079C10.5602 2.62647 10.4487 2.72931 10.0449 3.13311L9.45604 3.72094L11.7213 5.98617L12.3102 5.39833C12.7139 4.99457 12.8168 4.88307 12.8725 4.78818C13.0613 4.46561 13.0612 4.06585 12.8725 3.74326C12.8169 3.64827 12.7146 3.53752 12.3102 3.13311C11.9057 2.72863 11.795 2.6264 11.7 2.57079Z'

/**
 * 官方 IconTrashOutline16（dsh-client-ui-primitives，逐字镜像）。
 * 原实现的 path 在 976 字符处被截断——桶盖（"M8.53597 0.434431..." 起）整段丢失，
 * 渲染出来只有桶身、没有盖子（用户可见的「Icon 显示不全」）。
 */
const TRASH_SVG =
  '<svg width="16" height="16" viewBox="0 0 16 16" fill="none" xmlns="http://www.w3.org/2000/svg"><path d="M14.4782 4.84067L14.2138 10.1152C14.1102 12.1872 14.067 13.0115 13.3866 13.9607C13.1044 14.3546 12.7498 14.6912 12.3424 14.9535C11.8239 15.2872 11.2415 15.4316 10.5585 15.4998C9.88727 15.5668 9.04946 15.5656 7.99998 15.5656C6.95051 15.5656 6.1127 15.5668 5.44142 15.4998C4.75851 15.4316 4.17602 15.2872 3.65753 14.9535C3.25012 14.6912 2.89559 14.3546 2.61332 13.9607C1.93296 13.0115 1.88979 12.1872 1.78619 10.1152L1.52179 4.84067L2.89006 4.77277L3.15343 10.0463C3.26221 12.2218 3.32452 12.6015 3.72646 13.1624C3.90825 13.4161 4.13686 13.6334 4.39927 13.8023C4.66204 13.9714 5.00263 14.0792 5.57825 14.1367C6.16562 14.1953 6.92298 14.1963 7.99998 14.1963C9.07699 14.1963 9.83434 14.1953 10.4217 14.1367C10.9973 14.0792 11.3379 13.9714 11.6007 13.8023C11.8631 13.6334 12.0917 13.4161 12.2735 13.1624C12.6755 12.6015 12.7378 12.2218 12.8465 10.0463L13.1099 4.77277L14.4782 4.84067ZM5.43011 6.22849H6.7994V11.3909H5.43011V6.22849ZM9.20056 6.22849H10.5699V11.3909H9.20056V6.22849ZM8.53597 0.434431C9.17976 0.434431 9.6522 0.426926 10.0966 0.571258C10.2357 0.616451 10.3717 0.672554 10.502 0.738948C10.9182 0.951107 11.2464 1.29099 11.7015 1.74612L12.4978 2.54136H15.3742V3.91169H0.625732V2.54136H3.50218L4.29845 1.74612C4.75358 1.29099 5.08174 0.951107 5.49801 0.738948C5.62831 0.672554 5.76425 0.616451 5.90334 0.571258C6.34776 0.426926 6.82021 0.434431 7.46399 0.434431H8.53597ZM7.46399 1.80476C6.73208 1.80476 6.51641 1.81187 6.32617 1.87369C6.25545 1.89667 6.18668 1.92533 6.12041 1.95907C5.96398 2.03878 5.82348 2.16253 5.44142 2.54136H10.5585C10.1765 2.16253 10.036 2.03878 9.87955 1.95907C9.81329 1.92533 9.74452 1.89667 9.6738 1.87369C9.48356 1.81187 9.26789 1.80476 8.53597 1.80476H7.46399Z" fill="currentColor"/></svg>'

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

  /** 取官方菜单项的图标 path（多段 path 全部取出），用于与官方图标逐字比对。 */
  function iconPathsOf(button: Element): string[] {
    return Array.from(button.querySelectorAll('svg path')).map(
      (node) => node.getAttribute('d') ?? '',
    )
  }

  /**
   * 本插件菜单项的插入位置（insertBefore 的参照节点；null = 追加末尾）。
   *
   * 会话菜单官方顺序是「重命名 / 分叉会话 / 归档会话」，「AI 重命名」与官方「重命名」
   * 属同一类交互（改标题），必须紧跟其后——否则用户要在菜单两端找同一件事。
   * 与官方图标路径（OFFICIAL_RENAME_ICON_PATH，i18n 无关、版本内稳定）逐字比对定位。
   *
   * **官方 DOM 层级**（实测）：div[role=menu] > div[role=presentation] > div.itemWrap > button[role=menuitem]。
   * 菜单项外面还有一层包装 div——直接取 button.nextSibling 拿到的是**按钮内部的 label span**，
   * 拿它当 insertBefore 参照会跨父节点抛 NotFoundError（被重试逻辑静默吞掉，最终表现为落到末尾）。
   * 必须先上溯到"参与排列的那一层"再取参照：对不上则返回 null，退回追加末尾，绝不误插。
   */
  function insertPosition(viewport: Element): ChildNode | null {
    const items = Array.from(viewport.querySelectorAll('button[role="menuitem"]'))
    const renameItem = items.find((item) => iconPathsOf(item).includes(OFFICIAL_RENAME_ICON_PATH))
    if (renameItem === undefined) return null
    let anchor: Element = renameItem
    while (anchor.parentElement !== null && anchor.parentElement !== viewport) {
      anchor = anchor.parentElement
    }
    return anchor.nextSibling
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
      icon.innerHTML = LIST_PEN_SVG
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
    // 会话菜单：紧跟官方「重命名」；工作区菜单：官方菜单首项就是重命名，
    // 但我们的「清空会话」与「删除工作区」同类（批量/破坏性操作），保持追加在末尾。
    const before = anchor.kind === 'session' ? insertPosition(viewport) : null
    viewport.insertBefore(button, before)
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
