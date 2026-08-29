// @vitest-environment jsdom
import { describe, expect, it, vi } from 'vitest'
import { createTimelineDom, MOUNT_ATTR, SCROLLPORT_SELECTOR } from '../src/client/timeline-dom.js'

/** 构造官方 DOM（默认模式）：root > scrollport > flow > 行。 */
function buildDom() {
  // 每个用例独立 DOM：清掉上一用例残留，保证 locate 命中本用例的 flow
  document.body.innerHTML = ''
  const root = document.createElement('div')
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

/** 构造 column-host 模式 DOM：outer(data-conversation-scroll) > root > scroll > flow。 */
function buildColumnHostDom() {
  document.body.innerHTML = ''
  const outer = document.createElement('div')
  outer.setAttribute(SCROLLPORT_SELECTOR.slice(1, -1), '')
  const root = document.createElement('div')
  root.style.position = 'relative'
  const scroll = document.createElement('div')
  const flow = document.createElement('div')
  flow.setAttribute('data-chat-flow', '')
  const row = document.createElement('div')
  row.setAttribute('data-chat-flow-kind', 'user')
  row.setAttribute('data-chat-flow-key', 'k1')
  flow.appendChild(row)
  scroll.appendChild(flow)
  root.appendChild(scroll)
  outer.appendChild(root)
  document.body.appendChild(outer)
  return { outer, root, scroll, flow, row }
}

describe('createTimelineDom', () => {
  it('locate 默认模式沿父级链定位 scrollport', () => {
    const { root, scrollport, flow } = buildDom()
    const dom = createTimelineDom(document)
    const loc = dom.locate()
    expect(loc).not.toBeNull()
    expect(loc!.flow).toBe(flow)
    expect(loc!.scrollport).toBe(scrollport)
    expect(loc!.scrollport).not.toBe(root)
  })

  it('locate column-host 模式：外层 data-conversation-scroll 为 scrollport', () => {
    const { outer, scroll, flow } = buildColumnHostDom()
    const dom = createTimelineDom(document)
    const loc = dom.locate()
    expect(loc).not.toBeNull()
    expect(loc!.flow).toBe(flow)
    expect(loc!.scrollport).toBe(outer)
    expect(loc!.scrollport).not.toBe(scroll)
  })

  it('无 flow 时 locate 返回 null', () => {
    document.body.innerHTML = ''
    const dom = createTimelineDom(document)
    expect(dom.locate()).toBeNull()
  })

  it('mountHost 幂等创建带标记的挂载点（挂到对话输出容器 flow 内）', () => {
    const { scrollport, flow } = buildDom()
    const dom = createTimelineDom(document)
    const a = dom.mountHost()
    const b = dom.mountHost()
    expect(a).toBe(b)
    expect(a!.hasAttribute(MOUNT_ATTR)).toBe(true)
    // 挂载点跟随对话输出容器（[data-chat-flow]）：官方切换「对话/轨迹/记忆」
    // view 时 ChatView 整体卸载，挂载点随之消失 → rail 自动隐藏
    expect(a!.parentElement).toBe(flow)
    expect(document.querySelectorAll('[' + MOUNT_ATTR + ']').length).toBe(1)
    expect(scrollport.querySelector('[' + MOUNT_ATTR + ']')).not.toBeNull()
    // 挂载点仍在文档内（flow 位于 body 下，故 body 可查找到）
    expect(document.body.querySelector('[' + MOUNT_ATTR + ']')).not.toBeNull()
  })

  it('mountHost column-host 模式同样挂到 flow 内', () => {
    const { outer, flow } = buildColumnHostDom()
    const dom = createTimelineDom(document)
    const el = dom.mountHost()
    expect(el).not.toBeNull()
    expect(el!.parentElement).toBe(flow)
    // 挂载点位于 outer 内部（flow 在 outer 下），但 fixed 定位以视口为
    // containing block，行为与 body 顶层挂载一致
    expect(outer.querySelector('[' + MOUNT_ATTR + ']')).not.toBeNull()
    expect(flow.querySelector('[' + MOUNT_ATTR + ']')).not.toBeNull()
  })

  it('unmountHost 移除挂载点（flow 仍连接时）', () => {
    buildDom()
    const dom = createTimelineDom(document)
    dom.mountHost()
    dom.unmountHost()
    expect(document.querySelector('[' + MOUNT_ATTR + ']')).toBeNull()
  })

  it('flow 被卸载（切换 view）后：挂载点随 flow 消失，mountHost 在 flow 重建后新建', () => {
    const { flow } = buildDom()
    const dom = createTimelineDom(document)
    const first = dom.mountHost()
    expect(first).not.toBeNull()
    // 模拟官方卸载 ChatView（切换「轨迹/记忆」view）：flow 连同挂载点一起
    // 从 DOM 移除
    flow.remove()
    expect(first!.isConnected).toBe(false)
    // 挂载点已脱离文档：unmountHost 幂等（不抛错、无残留）
    dom.unmountHost()
    expect(document.querySelector('[' + MOUNT_ATTR + ']')).toBeNull()
    // 模拟切回「对话」view：flow 重建后重新挂载（新元素）
    const flow2 = document.createElement('div')
    flow2.setAttribute('data-chat-flow', '')
    document.body.appendChild(flow2)
    const second = dom.mountHost()
    expect(second).not.toBeNull()
    expect(second).not.toBe(first)
    expect(second!.parentElement).toBe(flow2)
  })

  it('collectRows 只收 user/steering 行并按 seqOf 映射（一次解析复用）', () => {
    const { flow } = buildDom()
    const other = document.createElement('div')
    other.setAttribute('data-chat-flow-kind', 'assistant')
    flow.appendChild(other)
    const dom = createTimelineDom(document)
    const seqOf = new Map<string, { anchorSeq: number }>([['k1', { anchorSeq: 42 }]])
    const rows = dom.collectRows(seqOf)
    expect(rows).toEqual([{ seq: 42, element: flow.firstElementChild as HTMLElement }])
  })

  it('collectRows 缺失映射返回空', () => {
    buildDom()
    const dom = createTimelineDom(document)
    expect(dom.collectRows(null)).toEqual([])
    expect(dom.collectRows(new Map())).toEqual([])
  })

  it('scrollToRow 平滑/立即两种行为（目标 = rect 差值 + 滚动量）', () => {
    const { scrollport, row } = buildDom()
    // jsdom 未实现 Element.scrollTo：先挂桩再 spy（同旧 scrollToTop 测试）
    scrollport.scrollTo = () => {}
    Object.defineProperty(row, 'getBoundingClientRect', {
      value: () => ({ top: 123, bottom: 123, left: 0, right: 0, width: 0, height: 0 }),
      configurable: true,
    })
    const dom = createTimelineDom(document)
    const spy = vi.spyOn(scrollport, 'scrollTo')
    dom.scrollToRow(row, true)
    expect(spy).toHaveBeenCalledWith({ top: 123, behavior: 'smooth' })
    dom.scrollToRow(row, false)
    expect(spy).toHaveBeenCalledWith({ top: 123, behavior: 'auto' })
  })

  it('scrollToRow 目标行在视口下方（rect 差值 + 滚动量）', () => {
    const { scrollport, row } = buildDom()
    scrollport.scrollTo = () => {}
    scrollport.scrollTop = 500
    Object.defineProperty(row, 'getBoundingClientRect', {
      value: () => ({ top: 700, bottom: 700, left: 0, right: 0, width: 0, height: 0 }),
      configurable: true,
    })
    const dom = createTimelineDom(document)
    const spy = vi.spyOn(scrollport, 'scrollTo')
    dom.scrollToRow(row, false)
    expect(spy).toHaveBeenCalledWith({ top: 1200, behavior: 'auto' })
  })

  it('prefersReducedMotion 使用注入值', () => {
    buildDom()
    const dom = createTimelineDom(document, () => true)
    expect(dom.prefersReducedMotion()).toBe(true)
  })
})
