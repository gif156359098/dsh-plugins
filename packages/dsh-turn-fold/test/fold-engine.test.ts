// @vitest-environment jsdom
import { describe, expect, it } from 'vitest'
import { FoldEngine, type FoldEngineConfig } from '../src/client/fold-engine.js'
import type { FoldDom, TurnWork } from '../src/client/fold-dom.js'

function work(turn: number, withRows = true): TurnWork {
  return {
    turn,
    rows: withRows
      ? [
          {
            element: document.createElement('div'),
            kind: 'tool',
            toolName: 'bash',
            isSearch: false,
          },
        ]
      : [],
    firstTarget: document.createElement('div'),
    tailRow: document.createElement('div'),
  }
}

function fakeDom(): FoldDom & { calls: string[] } {
  const calls: string[] = []
  return {
    calls,
    scan: () => [],
    locateFlow: () => null,
    applyFold: () => {
      calls.push('fold')
    },
    applyExpand: () => {
      calls.push('expand')
    },
    insertBar: (_w, expanded) => {
      calls.push(expanded ? 'bar:expanded' : 'bar:folded')
    },
    barExists: () => true,
    removeBar: () => {
      calls.push('removeBar')
    },
    stateMatches: () => true,
  }
}

function makeEngine(dom: FoldDom, overrides: Partial<FoldEngineConfig> = {}) {
  const config: FoldEngineConfig = {
    autoFold: () => true,
    isRememberedExpanded: () => false,
    ...overrides,
  }
  return new FoldEngine(dom, config)
}

describe('FoldEngine', () => {
  it('回合完成 → 自动折叠 + 插入折叠条', () => {
    const dom = fakeDom()
    const engine = makeEngine(dom)
    engine.handleTurnCompleted(work(1))
    expect(dom.calls).toEqual(['fold', 'bar:folded'])
    expect(engine.stateOf(1)).toBe('folded')
  })

  it('autoFold=false → 完成不折叠不插条', () => {
    const dom = fakeDom()
    const engine = makeEngine(dom, { autoFold: () => false })
    engine.handleTurnCompleted(work(1))
    expect(dom.calls).toEqual([])
  })

  it('记忆为展开 → 完成时直接展开态插条', () => {
    const dom = fakeDom()
    const engine = makeEngine(dom, { isRememberedExpanded: () => true })
    engine.handleTurnCompleted(work(1))
    expect(dom.calls).toEqual(['expand', 'bar:expanded'])
    expect(engine.stateOf(1)).toBe('expanded')
  })

  it('无工作行或未定号 → no-op', () => {
    const dom = fakeDom()
    const engine = makeEngine(dom)
    engine.handleTurnCompleted(work(1, false))
    engine.handleTurnCompleted(work(-1))
    expect(dom.calls).toEqual([])
  })

  it('toggle：折叠 ↔ 展开 往返', () => {
    const dom = fakeDom()
    const engine = makeEngine(dom)
    engine.handleTurnCompleted(work(1))
    dom.calls.length = 0
    engine.toggle(1)
    expect(dom.calls).toEqual(['expand', 'bar:expanded'])
    expect(engine.stateOf(1)).toBe('expanded')
    dom.calls.length = 0
    engine.toggle(1)
    expect(dom.calls).toEqual(['fold', 'bar:folded'])
  })

  it('toggle 未知回合 → no-op', () => {
    const dom = fakeDom()
    const engine = makeEngine(dom)
    engine.toggle(99)
    expect(dom.calls).toEqual([])
  })

  it('reconcile 幂等重放当前状态（React 清掉后自愈）', () => {
    const dom = fakeDom()
    const engine = makeEngine(dom)
    engine.handleTurnCompleted(work(1))
    dom.calls.length = 0
    engine.reconcile([work(1)])
    expect(dom.calls).toEqual(['fold', 'bar:folded'])
  })

  it('reconcileManaged：状态仍匹配的回合零操作，只修复损坏的', () => {
    const dom = fakeDom()
    const engine = makeEngine(dom)
    engine.handleTurnCompleted(work(1))
    engine.handleTurnCompleted(work(2))
    dom.calls.length = 0

    // 两个回合都匹配 → 零 DOM 操作
    engine.reconcileManaged()
    expect(dom.calls).toEqual([])

    // 回合 1 损坏（React 清了 bar/样式）→ 只重放回合 1
    dom.stateMatches = (w) => w.turn !== 1
    engine.reconcileManaged()
    expect(dom.calls).toEqual(['fold', 'bar:folded'])
  })

  it('reconcileManaged：展开态回合按展开重放', () => {
    const dom = fakeDom()
    const engine = makeEngine(dom)
    engine.handleTurnCompleted(work(1))
    engine.toggle(1) // → expanded
    dom.calls.length = 0
    dom.stateMatches = () => false
    engine.reconcileManaged()
    expect(dom.calls).toEqual(['expand', 'bar:expanded'])
  })

  it('expandAll 展开并清态（enabled=false 用）', () => {
    const dom = fakeDom()
    const engine = makeEngine(dom)
    engine.handleTurnCompleted(work(1))
    engine.handleTurnCompleted(work(2))
    dom.calls.length = 0
    engine.expandAll([work(1), work(2)])
    expect(dom.calls).toEqual(['expand', 'removeBar', 'expand', 'removeBar'])
    expect(engine.stateOf(1)).toBeUndefined()
  })

  it('reset 清空状态', () => {
    const dom = fakeDom()
    const engine = makeEngine(dom)
    engine.handleTurnCompleted(work(1))
    engine.reset()
    expect(engine.stateOf(1)).toBeUndefined()
  })
})
