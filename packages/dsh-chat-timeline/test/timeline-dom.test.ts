// @vitest-environment jsdom
import { describe, expect, it, vi } from 'vitest'
import { createTimelineDom, MOUNT_ATTR } from '../src/client/timeline-dom.js'

/** 构造官方 DOM：host(root, relative) > scrollport > flow > 行。 */
function buildDom() {
  // 每个用例独立 DOM：清掉上一用例残留，保证 locate 命中本用例的 flow
  document.body.innerHTML = ''
  const root = document.createElement('div')
  root.style.position = 'relative'
  const scrollport = document.createElement('div')
  const flow = document.createElement('div')
  flow.setAttribute('data-chat-flow', '')
  const row = document.createElement('div')
  row.setAttribute('data-chat-flow-kind', 'user')
  row.setAttribute('data-chat-flow-key', 'k1')
  flow.appendChild(row)
  scrollport.appendChild(flow)
  root.appendChild(scrollport)
  document.body.appendChild(root)
  return { root, scrollport, flow, row }
}

describe('createTimelineDom', () => {
  it('locate 沿父级链定位 scrollport 与 host', () => {
    const { root, scrollport, flow } = buildDom()
    const dom = createTimelineDom(document)
    const loc = dom.locate()
    expect(loc).not.toBeNull()
    expect(loc!.flow).toBe(flow)
    expect(loc!.scrollport).toBe(scrollport)
    expect(loc!.host).toBe(root)
  })

  it('无 flow 时 locate 返回 null', () => {
    document.body.innerHTML = ''
    const dom = createTimelineDom(document)
    expect(dom.locate()).toBeNull()
  })

  it('mountHost 幂等创建带标记的挂载点', () => {
    const { root } = buildDom()
    const dom = createTimelineDom(document)
    const a = dom.mountHost()
    const b = dom.mountHost()
    expect(a).toBe(b)
    expect(a!.hasAttribute(MOUNT_ATTR)).toBe(true)
    expect(root.querySelectorAll('[' + MOUNT_ATTR + ']').length).toBe(1)
  })

  it('unmountHost 移除挂载点', () => {
    const { root } = buildDom()
    const dom = createTimelineDom(document)
    dom.mountHost()
    dom.unmountHost()
    expect(root.querySelector('[' + MOUNT_ATTR + ']')).toBeNull()
  })

  it('collectRows 只收 user/steering 行并按 resolveSeq 映射', () => {
    const { flow } = buildDom()
    const other = document.createElement('div')
    other.setAttribute('data-chat-flow-kind', 'assistant')
    flow.appendChild(other)
    const dom = createTimelineDom(document)
    const rows = dom.collectRows((key) => (key === 'k1' ? 42 : null))
    expect(rows).toEqual([{ seq: 42, element: flow.firstElementChild as HTMLElement }])
  })

  it('rowTopOf 返回行相对 scrollport 内容顶部的偏移', () => {
    const { row } = buildDom()
    // jsdom 无布局：用 offsetTop 手动赋值（offsetTop 是只读，需 defineProperty）
    Object.defineProperty(row, 'offsetTop', { value: 300, configurable: true })
    const dom = createTimelineDom(document)
    expect(dom.rowTopOf(row)).toBe(300)
  })

  it('scrollToTop 平滑/立即两种行为', () => {
    const { scrollport } = buildDom()
    // jsdom 未实现 Element.scrollTo（只有 window.scrollTo）：先挂桩再 spy
    scrollport.scrollTo = () => {}
    const spy = vi.spyOn(scrollport, 'scrollTo')
    const dom = createTimelineDom(document)
    dom.scrollToTop(123, true)
    expect(spy).toHaveBeenCalledWith({ top: 123, behavior: 'smooth' })
    dom.scrollToTop(456, false)
    expect(spy).toHaveBeenCalledWith({ top: 456, behavior: 'auto' })
  })

  it('prefersReducedMotion 使用注入值', () => {
    buildDom()
    const dom = createTimelineDom(document, () => true)
    expect(dom.prefersReducedMotion()).toBe(true)
  })
})
