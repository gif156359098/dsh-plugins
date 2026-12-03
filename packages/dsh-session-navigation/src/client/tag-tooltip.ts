import type { ConfigForm } from '@deepseek-ai/dsh-client-ui-settings/client'
import type { NavigationConfig } from './ConfigCard.js'
import { tagOf } from './model.js'
import type { NavigationStore } from './store.js'
import styles from './tag-tooltip.module.css'

/**
 * 色条 3px 之外还有官方 leading 状态槽（加载/运行图标）和间距；热区覆盖到标题前，
 * 但不进入标题文本，避免鼠标划过标题时误弹提示。
 */
const HIT_WIDTH = 32
const VIEWPORT_EDGE = 8
const TOOLTIP_GAP = 6

function rowOf(target: EventTarget | null): HTMLElement | null {
  if (!(target instanceof Element)) return null
  return target.closest<HTMLElement>('[data-row-key^="session:"]')
}

function sessionIdOf(row: HTMLElement): string | null {
  const key = row.dataset.rowKey
  if (key === undefined || !key.startsWith('session:')) return null
  const id = key.slice('session:'.length)
  return id === '' ? null : id
}

/**
 * 侧栏标签的低干扰提示。
 *
 * 行尾徽标会让标题在 hover 时被挤窄，所以视觉上只保留左侧 3px 色条；
 * 鼠标进入行首 10px 或键盘聚焦会话行时，再显示标签名、来源与置信度。
 * 这里只挂 document 级事件，不往官方 React 行里插节点，避免重渲染冲掉。
 */
export function installTagTooltip(
  store: NavigationStore,
  config: ConfigForm<NavigationConfig>,
  t: (key: string) => string,
): () => void {
  const root = document.createElement('div')
  root.className = styles.tooltip
  root.dataset.sessionNavigation = 'tag-tooltip'
  root.setAttribute('role', 'tooltip')

  const dot = document.createElement('span')
  dot.className = styles.dot
  const label = document.createElement('span')
  label.className = styles.label
  const meta = document.createElement('span')
  meta.className = styles.meta
  root.append(dot, label, meta)
  document.body.append(root)

  let activeRow: HTMLElement | null = null
  let visible = false

  const tagsEnabled = (): boolean => {
    const snap = config.getSnapshot()
    return snap.status !== 'ready' || snap.value?.showTags !== false
  }

  const hide = (): void => {
    if (!visible) return
    visible = false
    delete root.dataset.visible
    delete root.dataset.sessionId
    root.style.left = ''
    root.style.top = ''
    activeRow = null
  }

  const place = (row: HTMLElement): void => {
    const rect = row.getBoundingClientRect()
    // 先归零再量尺寸，避免上一行留下的 left/top 把 offsetWidth 影响成异常值。
    root.style.left = '0px'
    root.style.top = '0px'
    const width = root.offsetWidth
    const height = root.offsetHeight
    let left = rect.left + VIEWPORT_EDGE
    // 放在会话行框外侧：上方优先，顶部空间不足时放到下方，避免盖住当前标题。
    let top = rect.top - height - TOOLTIP_GAP
    if (top < VIEWPORT_EDGE) top = rect.bottom + TOOLTIP_GAP
    if (top + height > window.innerHeight - VIEWPORT_EDGE) {
      top = Math.max(VIEWPORT_EDGE, rect.top - height - TOOLTIP_GAP)
    }
    if (left + width > window.innerWidth - VIEWPORT_EDGE) {
      left = Math.max(VIEWPORT_EDGE, window.innerWidth - width - VIEWPORT_EDGE)
    }
    root.style.left = `${Math.round(left)}px`
    root.style.top = `${Math.round(top)}px`
  }

  const show = (row: HTMLElement, id: string): void => {
    if (!tagsEnabled()) {
      hide()
      return
    }
    const snap = store.getSnapshot()
    const found = tagOf(snap.state, snap.defs, id)
    if (found === undefined) {
      hide()
      return
    }
    const source = found.assignment.source === 'auto' ? t('palette.auto') : t('palette.manual')
    const confidence =
      found.assignment.source === 'auto' ? ` ${Math.round(found.assignment.confidence * 100)}%` : ''
    dot.style.setProperty('--tag-color', found.def.color)
    label.textContent = found.def.label
    meta.textContent = `${source}${confidence}`
    activeRow = row
    visible = true
    root.dataset.visible = 'true'
    root.dataset.sessionId = id
    place(row)
  }

  const onPointerMove = (event: PointerEvent): void => {
    // 触摸没有 hover 语义；拖拽/选择时也不弹提示。
    if (event.pointerType === 'touch' || event.buttons !== 0) {
      hide()
      return
    }
    const row = rowOf(event.target)
    if (row === null) {
      hide()
      return
    }
    const rect = row.getBoundingClientRect()
    const inLeadingZone =
      event.clientX - rect.left <= HIT_WIDTH &&
      event.clientY >= rect.top &&
      event.clientY <= rect.bottom
    if (!inLeadingZone) {
      hide()
      return
    }
    const id = sessionIdOf(row)
    if (id === null) {
      hide()
      return
    }
    if (activeRow !== row) show(row, id)
  }

  const onFocusIn = (event: FocusEvent): void => {
    // 只有键盘 modality 才把 tooltip 当成可访问性补充；鼠标点击行不弹。
    if (document.documentElement.dataset.inputModality !== 'keyboard') return
    const row = rowOf(event.target)
    if (row === null) {
      hide()
      return
    }
    const id = sessionIdOf(row)
    if (id !== null) show(row, id)
  }

  const onFocusOut = (event: FocusEvent): void => {
    if (activeRow === null) return
    const next = event.relatedTarget
    if (next instanceof Node && activeRow.contains(next)) return
    hide()
  }

  const onPointerDown = (): void => hide()
  const onKeyDown = (event: KeyboardEvent): void => {
    if (event.key === 'Escape') hide()
  }
  const onScroll = (): void => hide()
  const onResize = (): void => hide()
  const onVisibility = (): void => hide()

  // 标签/配置变化时只刷新当前提示，不要因为一次无关的 store emit 把它闪没。
  const refresh = (): void => {
    if (!visible) return
    if (activeRow === null || !activeRow.isConnected) {
      hide()
      return
    }
    const id = sessionIdOf(activeRow)
    if (id === null) {
      hide()
      return
    }
    show(activeRow, id)
  }
  const stopStore = store.subscribe(refresh)
  const stopConfig = config.subscribe(refresh)

  document.addEventListener('pointermove', onPointerMove, true)
  document.addEventListener('focusin', onFocusIn, true)
  document.addEventListener('focusout', onFocusOut, true)
  document.addEventListener('pointerdown', onPointerDown, true)
  document.addEventListener('keydown', onKeyDown, true)
  document.addEventListener('scroll', onScroll, true)
  window.addEventListener('resize', onResize)
  document.addEventListener('visibilitychange', onVisibility)

  return () => {
    stopStore()
    stopConfig()
    document.removeEventListener('pointermove', onPointerMove, true)
    document.removeEventListener('focusin', onFocusIn, true)
    document.removeEventListener('focusout', onFocusOut, true)
    document.removeEventListener('pointerdown', onPointerDown, true)
    document.removeEventListener('keydown', onKeyDown, true)
    document.removeEventListener('scroll', onScroll, true)
    window.removeEventListener('resize', onResize)
    document.removeEventListener('visibilitychange', onVisibility)
    root.remove()
  }
}
