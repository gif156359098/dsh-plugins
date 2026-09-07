import { describe, expect, it } from 'vitest'
import {
  caretAtFirstLine,
  caretAtLastLine,
  deriveEntries,
  deriveHistoryTexts,
  leadingGrowth,
  navInterrupt,
  navReset,
  navStep,
  nodeText,
  visualLineFromText,
  type HistoryNodeLike,
  type HistoryRecordLike,
  type NavState,
} from '../src/client/history.js'

const n = (kind: string, ...texts: (string | null)[]): HistoryNodeLike => ({
  kind,
  content: texts.map((text) => (text === null ? { type: 'image' } : { type: 'text', text })),
})
const rec = (text: string, seq = 1): HistoryRecordLike => ({ seq, time: 0, turn: 0, text })
const IDLE: NavState = { entries: [], cursor: null, liveDraft: '' }

describe('deriveEntries', () => {
  it('joins text blocks of user nodes with newlines, oldest first', () => {
    const nodes = [n('user', 'a'), n('user', 'b', 'c')]
    expect(deriveEntries(nodes)).toEqual(['a', 'b\nc'])
  })
  it('skips image-only and empty messages', () => {
    const nodes = [n('user', null), n('user', ''), n('user', '  '), n('user', 'x')]
    expect(deriveEntries(nodes)).toEqual(['x'])
  })
  it('skips consecutive duplicates but keeps non-adjacent repeats', () => {
    const nodes = [n('user', 'hi'), n('user', 'hi'), n('user', 'yo'), n('user', 'hi')]
    expect(deriveEntries(nodes)).toEqual(['hi', 'yo', 'hi'])
  })
  it('includes steering nodes and ignores other kinds', () => {
    const nodes = [
      n('context', 'ctx'),
      n('steering', 'steer'),
      n('user', 'usr'),
      n('assistant', 'asst'),
    ]
    expect(deriveEntries(nodes)).toEqual(['steer', 'usr'])
  })
})

describe('nodeText', () => {
  it('joins text blocks with newlines and ignores non-text', () => {
    expect(nodeText(n('user', 'a', 'b'))).toBe('a\nb')
    expect(nodeText(n('user', null, 'x'))).toBe('x')
    expect(nodeText(n('user', null))).toBe('')
  })
})

describe('deriveHistoryTexts', () => {
  it('保序派生、trim 空跳过、连续重复去重', () => {
    expect(
      deriveHistoryTexts([rec('a'), rec(''), rec('  '), rec('b'), rec('b'), rec('c')]),
    ).toEqual(['a', 'b', 'c'])
  })
  it('undefined → 空数组', () => {
    expect(deriveHistoryTexts(undefined)).toEqual([])
  })
})

describe('caretAtFirstLine / caretAtLastLine', () => {
  it('单行恒真', () => {
    expect(caretAtFirstLine('abc', 1)).toBe(true)
    expect(caretAtLastLine('abc', 1)).toBe(true)
  })
  it('多行首行/末行判定', () => {
    expect(caretAtFirstLine('a\nb', 1)).toBe(true)
    expect(caretAtFirstLine('a\nb', 2)).toBe(false)
    expect(caretAtLastLine('a\nb', 2)).toBe(true)
    expect(caretAtLastLine('a\nb', 1)).toBe(false)
  })
})

describe('visualLineFromText（textarea 近似）', () => {
  it('单行 → only', () => {
    expect(visualLineFromText('x', 0)).toBe('only')
    expect(visualLineFromText('x', 1)).toBe('only')
  })
  it('首行 → first；末行 → last；中间行 → middle', () => {
    expect(visualLineFromText('a\nb\nc', 1)).toBe('first')
    expect(visualLineFromText('a\nb\nc', 5)).toBe('last')
    expect(visualLineFromText('a\nb\nc', 3)).toBe('middle')
  })
  it('空行场景：三行、第二行空、光标第二行 → middle（不拦截）', () => {
    expect(visualLineFromText('a\n\nc', 2)).toBe('middle')
    expect(visualLineFromText('a\n\nc', 3)).toBe('last')
  })
})

describe('leadingGrowth / navStep（状态机保持既有语义）', () => {
  it('头部扩展返回增量', () => {
    expect(leadingGrowth(['x', 'a', 'b'], ['a', 'b'])).toBe(1)
    expect(leadingGrowth(['a', 'b'], ['a', 'b'])).toBe(0)
  })
  it('内容变化/缩短返回 0', () => {
    expect(leadingGrowth(['x', 'a', 'b'], ['a', 'c'])).toBe(0)
    expect(leadingGrowth(['a'], ['a', 'b'])).toBe(0)
  })
  it('激活落在最新条目', () => {
    const r = navStep(IDLE, 'up', '', ['a', 'b'])
    expect(r.draft).toBe('b')
    expect(r.state.cursor).toBe(1)
  })
  it('up 前移 / down 后移', () => {
    let s = navStep(IDLE, 'up', '', ['a', 'b']).state
    s = navStep(s, 'up', 'b', ['a', 'b']).state
    expect(s.cursor).toBe(0)
    const down = navStep(s, 'down', 'a', ['a', 'b'])
    expect(down.draft).toBe('b')
    expect(down.state.cursor).toBe(1)
  })
  it('越过最新恢复草稿并退出', () => {
    let s = navStep(IDLE, 'up', 'draft', ['a', 'b']).state
    s = navStep(s, 'down', 'b', ['a', 'b']).state // → sentinel
    expect(s.cursor).toBe(2)
    const r = navStep(s, 'down', 'b', ['a', 'b'])
    expect(r.draft).toBe('draft')
    expect(r.state.cursor).toBeNull()
  })
  it('尾部扩展（新发送）→ 会话变更重置', () => {
    const s = navStep(IDLE, 'up', '', ['a']).state
    const r = navStep(s, 'up', 'a', ['a', 'b'])
    // 变化后 ↑ 按未激活处理：落在最新一条
    expect(r.draft).toBe('b')
  })
  it('头部扩展（缓存渐进）→ 容忍；步进仍指向当前条目的前一条', () => {
    const s = navStep(IDLE, 'up', '', ['b', 'c']).state // cursor=1（显示 c）
    const r = navStep(s, 'up', 'c', ['a', 'b', 'c'])
    // 扩展 +1 后 c 的新下标=2；本步 up 前移一条 → 1（b）
    expect(r.state.entries).toEqual(['a', 'b', 'c'])
    expect(r.state.cursor).toBe(1)
    expect(r.draft).toBe('b')
  })
  it('编辑打断：cursor 清空、entries 保留', () => {
    const s = navStep(IDLE, 'up', '', ['a']).state
    const i = navInterrupt(s)
    expect(i.cursor).toBeNull()
    expect(i.entries).toEqual(['a'])
  })
  it('navReset 完全重置', () => {
    expect(navReset()).toEqual(IDLE)
  })
})
