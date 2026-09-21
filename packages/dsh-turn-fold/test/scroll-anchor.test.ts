// @vitest-environment jsdom -- 守卫要真实 DOM 与几何
import { describe, expect, it } from 'vitest'
import { createFoldAnchorGuard } from '../src/client/scroll-anchor.js'

interface FakeRow {
  key: string
  height: number
}

/** 假布局：行按顺序堆叠，rect 每次按当前行高与 scrollTop 现算（折叠 = 改 height）。 */
const mount = (rows: FakeRow[], clientHeight = 800) => {
  document.body.innerHTML = '<div data-conversation-scroll><div data-chat-flow></div></div>'
  const el = document.querySelector('[data-conversation-scroll]') as HTMLElement
  const flow = document.querySelector('[data-chat-flow]') as HTMLElement
  const model = { scrollTop: 0, clientHeight }
  const total = (): number => rows.reduce((sum, row) => sum + row.height, 0)
  const rectOf = (top: number, height: number): DOMRect =>
    ({
      top,
      bottom: top + height,
      left: 0,
      right: 800,
      width: 800,
      height,
      x: 0,
      y: top,
      toJSON: () => ({}),
    }) as DOMRect
  Object.defineProperty(el, 'scrollTop', {
    configurable: true,
    get: () => model.scrollTop,
    set: (value: number) => {
      model.scrollTop = value
    },
  })
  Object.defineProperty(el, 'clientHeight', { configurable: true, get: () => model.clientHeight })
  Object.defineProperty(el, 'scrollHeight', { configurable: true, get: () => total() })
  el.getBoundingClientRect = () => rectOf(0, model.clientHeight)
  rows.forEach((row, index) => {
    const node = document.createElement('div')
    node.setAttribute('data-chat-flow-key', row.key)
    node.getBoundingClientRect = () => {
      const offset = rows.slice(0, index).reduce((sum, item) => sum + item.height, 0)
      return rectOf(offset - model.scrollTop, row.height)
    }
    flow.appendChild(node)
  })
  /** 视口顶部那一行相对容器顶端的距离（与守卫的判据一致）。 */
  const anchorScreen = (): number | null => {
    const nodes = Array.from(flow.querySelectorAll('[data-chat-flow-key]'))
    for (const node of nodes) {
      const rect = node.getBoundingClientRect()
      if (rect.bottom > 1) return Math.round(rect.top)
    }
    return null
  }
  return { el, model, rows, flow, anchorScreen }
}

const makeRows = (count: number, height = 300): FakeRow[] =>
  Array.from({ length: count }, (_, i) => ({ key: 'k' + String(i), height }))

describe('createFoldAnchorGuard', () => {
  it('折叠发生在视口之上时，把锚点行钉回原处', () => {
    const rows = makeRows(20)
    const { el, model, anchorScreen } = mount(rows)
    model.scrollTop = 2000
    const before = anchorScreen()
    const guard = createFoldAnchorGuard({ root: document, enabled: () => true })
    guard.start()
    expect(before).not.toBeNull()
    // 视口之上的 3 行被折叠（各 300 → 50）：内容整体缩短 750px
    rows[2]!.height = 50
    rows[3]!.height = 50
    rows[4]!.height = 50
    guard.check()
    expect(el.scrollTop).toBe(1250) // 2000 - 750
    expect(anchorScreen()).toBe(before) // 锚点行回到原来的屏幕位置
    guard.dispose()
  })

  it('用户正在滚动时不介入，停手后恢复补偿', async () => {
    const rows = makeRows(20)
    const { el, model } = mount(rows)
    model.scrollTop = 2000
    const guard = createFoldAnchorGuard({ root: document, enabled: () => true })
    guard.start()
    // 用户滚动：官方锚定同样会改 scrollTop，所以判据只能是"用户是否在输入"
    document.dispatchEvent(new Event('wheel'))
    model.scrollTop = 1500
    rows[2]!.height = 50
    guard.check()
    expect(el.scrollTop).toBe(1500) // 用户正在动，不抢滚动条
    // 宽限窗口过去后，同样的一次折叠会被补偿（基准 = 上一步的屏幕位置）
    await new Promise((resolve) => setTimeout(resolve, 350))
    const before = el.scrollTop
    rows[3]!.height = 50
    guard.check()
    expect(el.scrollTop).toBe(before - 250)
    guard.dispose()
  })

  it('贴着底部时不介入（交给官方跟随底部）', () => {
    const rows = makeRows(20)
    const { el, model } = mount(rows)
    model.scrollTop = 6000 - 800
    const guard = createFoldAnchorGuard({ root: document, enabled: () => true })
    guard.start()
    rows[2]!.height = 50
    guard.check()
    expect(el.scrollTop).toBe(5200)
    guard.dispose()
  })

  it('开关关闭时不做任何事', () => {
    const rows = makeRows(20)
    const { el, model } = mount(rows)
    model.scrollTop = 2000
    const guard = createFoldAnchorGuard({ root: document, enabled: () => false })
    guard.start()
    rows[2]!.height = 50
    guard.check()
    expect(el.scrollTop).toBe(2000)
    guard.dispose()
  })

  it('用户滚动后不再被拉回（基准随滚动刷新）', async () => {
    const rows = makeRows(20)
    const { el, model } = mount(rows)
    model.scrollTop = 2000
    const guard = createFoldAnchorGuard({ root: document, enabled: () => true })
    guard.start()
    // 用户往上滚：先有滚轮输入，再改 scrollTop 并派发 scroll（浏览器顺序）
    document.dispatchEvent(new Event('wheel'))
    model.scrollTop = 1500
    el.dispatchEvent(new Event('scroll'))
    await new Promise((resolve) => setTimeout(resolve, 350)) // 宽限窗口过去
    // 没有任何布局变化，只是有一次检查：不得把用户按回滚动前的位置
    guard.check()
    expect(el.scrollTop).toBe(1500)
    guard.dispose()
  })

  it('输出中（data-streaming）不介入，输出结束后的折叠仍会补偿', () => {
    const rows = makeRows(20)
    const { el, model } = mount(rows)
    model.scrollTop = 2000
    const guard = createFoldAnchorGuard({ root: document, enabled: () => true })
    guard.start()
    const streaming = document.createElement('div')
    streaming.setAttribute('data-streaming', '')
    document.body.appendChild(streaming)
    rows[2]!.height = 50
    rows[3]!.height = 50
    guard.check()
    expect(el.scrollTop).toBe(2000) // 输出中内容自己在长，交给官方
    streaming.remove()
    // 注意只折叠被追踪行（k6）**之上**的行：行自己的高度变化不影响它自己的顶端
    rows[4]!.height = 50
    rows[5]!.height = 50
    guard.check()
    expect(el.scrollTop).toBe(1500) // 输出结束后：-500 的折叠照样钉回
    guard.dispose()
  })

  it('结构变更（插入行）不修正：官方自己会做锚定补偿，避免重复补偿', async () => {
    const rows = makeRows(20)
    const { el, model, flow } = mount(rows)
    model.scrollTop = 2000
    const guard = createFoldAnchorGuard({ root: document, enabled: () => true })
    guard.start()
    // 上方插入 200px 的内容，同时官方把 scrollTop 加 200（= 官方自己的锚定补偿）
    rows[0]!.height = 500
    model.scrollTop = 2200
    const node = document.createElement('div')
    node.setAttribute('data-chat-flow-key', 'inserted')
    flow.appendChild(node) // 触发 childList 变更
    await new Promise((resolve) => setTimeout(resolve, 0)) // 等 MutationObserver 回调
    expect(el.scrollTop).toBe(2200)
    guard.dispose()
  })
})
