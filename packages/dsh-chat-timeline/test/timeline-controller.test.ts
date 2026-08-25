// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest'
import { createTimelineController } from '../src/client/timeline-controller.js'
import type { ConversationNodeLike } from '../src/client/timeline-model.js'

// jsdom 的 window.innerHeight 为 0，currentSeq 按视口计算前先固定为 600，用例结束后恢复
const ORIGINAL_INNER_HEIGHT = window.innerHeight
Object.defineProperty(window, 'innerHeight', { value: 600, configurable: true })

afterEach(() => {
  Object.defineProperty(window, 'innerHeight', { value: ORIGINAL_INNER_HEIGHT, configurable: true })
})

const nodes = (kinds: [string, number][]): ConversationNodeLike[] =>
  kinds.map(([kind, seq]) => ({
    kind,
    seq,
    time: seq * 1000,
    content: [{ kind: 'text', text: `m${seq}` }],
  }))

function fakeRow(seq: number, offsetTop: number): { seq: number; element: HTMLElement } {
  const el = document.createElement('div')
  Object.defineProperty(el, 'offsetTop', { value: offsetTop, configurable: true })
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
    resolveScroll: () => ({ scrollTop: 100 }),
    getSide: () => 'right' as const,
    ...overrides,
  }
  return createTimelineController(deps)
}

describe('createTimelineController', () => {
  it('派生 entries 与 tops（top = offsetTop - scrollTop）', () => {
    const c = setup()
    const s = c.getSnapshot()
    expect(s.entries.map((e) => e.seq)).toEqual([1, 2])
    expect(s.tops).toEqual([
      { seq: 1, top: -100 },
      { seq: 2, top: 400 },
    ])
  })

  it('currentSeq 按视口计算（视口高 600，scrollTop 100 → 视口 [100, 700]）', () => {
    const c = setup()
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

  it('side 变化经 refresh 生效', () => {
    let side: 'left' | 'right' = 'right'
    const c = setup({ getSide: () => side })
    expect(c.getSnapshot().side).toBe('right')
    side = 'left'
    c.refresh()
    expect(c.getSnapshot().side).toBe('left')
  })
})
