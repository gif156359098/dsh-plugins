// @vitest-environment jsdom
import { describe, expect, it, vi } from 'vitest'
import { createTimelineController } from '../src/client/timeline-controller.js'
import type { ConversationNodeLike } from '../src/client/timeline-model.js'

const nodes = (kinds: [string, number][]): ConversationNodeLike[] =>
  kinds.map(([kind, seq]) => ({
    kind,
    seq,
    time: seq * 1000,
    content: [{ kind: 'text', text: `m${seq}` }],
  }))

/** 行视口坐标（getBoundingClientRect().top 实测值，jsdom 默认全 0 需桩）。 */
function fakeRow(seq: number, rectTop: number): { seq: number; element: HTMLElement } {
  const el = document.createElement('div')
  Object.defineProperty(el, 'getBoundingClientRect', {
    value: () => ({ top: rectTop, bottom: rectTop, left: 0, right: 0, width: 0, height: 0 }),
    configurable: true,
  })
  return { seq, element: el }
}

function setup(overrides: Partial<Parameters<typeof createTimelineController>[0]> = {}) {
  const deps = {
    resolveNodes: () =>
      nodes([
        ['user', 1],
        ['user', 2],
      ]),
    resolveRows: () => [fakeRow(1, 0), fakeRow(2, 500)],
    resolveScroll: () => ({ viewportHeight: 600, scrollportTop: 0 }),
    getSide: () => 'right' as const,
    ...overrides,
  }
  return createTimelineController(deps)
}

describe('createTimelineController', () => {
  it('派生 entries 与 currentSeq（行中心距视口 40% 线最近）', () => {
    const c = setup()
    const s = c.getSnapshot()
    expect(s.entries.map((e) => e.seq)).toEqual([1, 2])
    // 行 rect.top 0/500（height 0）→ center 0/500；线 = 600×0.4 = 240 → seq 1
    expect(s.currentSeq).toBe(1)
  })

  it('scrollport 偏移参与坐标换算（视口滚动/外层滚动时 rect 差值不变）', () => {
    const c = setup({
      // scrollport 视口坐标下移 300（外层滚动），行 rect.top 同步 +300 → 差值不变
      resolveRows: () => [fakeRow(1, 300), fakeRow(2, 800)],
      resolveScroll: () => ({ viewportHeight: 600, scrollportTop: 300 }),
    })
    expect(c.getSnapshot().currentSeq).toBe(1)
  })

  it('currentSeq 取距 40% 线最近的行（行高参与中心计算）', () => {
    // center = rect.top − scrollportTop + height/2；线 240 → dist 140/60/260 → seq 2
    const c = setup({
      resolveRows: () => [
        { seq: 1, element: rectEl(100, 0) },
        { seq: 2, element: rectEl(300, 0) },
        { seq: 3, element: rectEl(500, 0) },
      ],
    })
    expect(c.getSnapshot().currentSeq).toBe(2)
  })

  it('少于 2 条用户消息 hidden=true', () => {
    const c = setup({ resolveNodes: () => nodes([['user', 1]]) })
    expect(c.getSnapshot().hidden).toBe(true)
  })

  it('steering 也计入条目', () => {
    const c = setup({
      resolveNodes: () =>
        nodes([
          ['user', 1],
          ['steering', 2],
        ]),
    })
    expect(c.getSnapshot().hidden).toBe(false)
    expect(c.getSnapshot().entries.map((e) => e.seq)).toEqual([1, 2])
  })

  it('快照变化后 refresh 发布新状态并通知订阅者', () => {
    let nodesList: ConversationNodeLike[] = nodes([['user', 1]])
    const c = setup({ resolveNodes: () => nodesList })
    const listener = vi.fn()
    c.subscribe(listener)
    nodesList = nodes([
      ['user', 1],
      ['user', 2],
    ])
    c.refresh()
    expect(listener).toHaveBeenCalledTimes(1)
    expect(c.getSnapshot().hidden).toBe(false)
  })

  it('节点引用不变时 entries 引用稳定（React memo 前提）', () => {
    const nodesList = nodes([
      ['user', 1],
      ['user', 2],
    ])
    const c = setup({ resolveNodes: () => nodesList })
    const s1 = c.getSnapshot()
    c.refresh()
    expect(c.getSnapshot().entries).toBe(s1.entries)
  })

  it('scrollTop 未变时复用 currentSeq（跳过行 rect 计算），滚动量变化才重算', () => {
    const rectFn = vi.fn(() => ({
      top: 100,
      bottom: 100,
      left: 0,
      right: 0,
      width: 0,
      height: 0,
    }))
    const el = document.createElement('div')
    Object.defineProperty(el, 'getBoundingClientRect', { value: rectFn, configurable: true })
    const nodesList = nodes([['user', 1]])
    let scrollTop = 100
    const c = setup({
      resolveNodes: () => nodesList, // 引用稳定：门控只看 scrollTop
      resolveRows: () => [{ seq: 1, element: el }],
      resolveScroll: () => ({ viewportHeight: 600, scrollportTop: 0, scrollTop }),
    })
    c.getSnapshot()
    expect(rectFn).toHaveBeenCalledTimes(1)
    c.refresh() // scrollTop 未变：跳过 rect（典型流式刷新场景）
    expect(rectFn).toHaveBeenCalledTimes(1)
    scrollTop = 250
    c.refresh() // 滚动量变化：重算
    expect(rectFn).toHaveBeenCalledTimes(2)
  })

  it('side 变化经 refresh 生效', () => {
    let side: 'left' | 'right' = 'right'
    const c = setup({ getSide: () => side })
    expect(c.getSnapshot().side).toBe('right')
    side = 'left'
    c.refresh()
    expect(c.getSnapshot().side).toBe('left')
  })
})

/** 带 rect 桩的行元素（top/height 自定义）。 */
function rectEl(top: number, height: number): HTMLElement {
  const el = document.createElement('div')
  Object.defineProperty(el, 'getBoundingClientRect', {
    value: () => ({ top, bottom: top + height, left: 0, right: 0, width: 0, height }),
    configurable: true,
  })
  return el
}
