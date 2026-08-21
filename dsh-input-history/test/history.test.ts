import { describe, expect, it } from 'vitest'
import {
  caretAtFirstLine,
  caretAtLastLine,
  deriveEntries,
  navInterrupt,
  navReset,
  navStep,
  type HistoryNodeLike,
  type NavState,
} from '../src/client/history.js'

const n = (kind: string, ...texts: (string | null)[]): HistoryNodeLike => ({
  kind,
  content: texts.map((text) => (text === null ? { type: 'image' } : { type: 'text', text })),
})
const IDLE: NavState = { entries: [], cursor: null, liveDraft: '' }

describe('deriveEntries', () => {
  it('joins text blocks of user nodes, oldest first', () => {
    const nodes = [n('user', 'a'), n('user', 'b', 'c')]
    expect(deriveEntries(nodes)).toEqual(['a', 'bc'])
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

describe('caretAtFirstLine', () => {
  it('true for single-line drafts at any caret', () => {
    expect(caretAtFirstLine('hello', 0)).toBe(true)
    expect(caretAtFirstLine('hello', 5)).toBe(true)
  })
  it('true only before the first newline', () => {
    expect(caretAtFirstLine('a\nb', 0)).toBe(true)
    expect(caretAtFirstLine('a\nb', 1)).toBe(true)
    expect(caretAtFirstLine('a\nb', 2)).toBe(false)
    expect(caretAtFirstLine('a\nb', 3)).toBe(false)
  })
  it('true for empty draft', () => {
    expect(caretAtFirstLine('', 0)).toBe(true)
  })
})

describe('caretAtLastLine', () => {
  it('true for single-line drafts at any caret', () => {
    expect(caretAtLastLine('hello', 0)).toBe(true)
  })
  it('true only after the last newline', () => {
    expect(caretAtLastLine('a\nb', 0)).toBe(false)
    expect(caretAtLastLine('a\nb', 1)).toBe(false)
    expect(caretAtLastLine('a\nb', 2)).toBe(true)
    expect(caretAtLastLine('a\nb', 3)).toBe(true)
  })
  it('true for empty draft', () => {
    expect(caretAtLastLine('', 0)).toBe(true)
  })
})

describe('navStep', () => {
  const entries = ['first', 'second', 'third']

  it('up on idle activates at the newest entry, saving liveDraft', () => {
    const r = navStep(IDLE, 'up', 'typing', entries)
    expect(r.draft).toBe('third')
    expect(r.state).toEqual({ entries, cursor: 2, liveDraft: 'typing' })
  })
  it('up on idle with no entries returns null draft (pass through)', () => {
    const r = navStep(IDLE, 'up', '', [])
    expect(r.draft).toBeNull()
    expect(r.state).toEqual(IDLE)
  })
  it('up moves backward; stays at the oldest entry', () => {
    const a = navStep(IDLE, 'up', '', entries)
    const b = navStep(a.state, 'up', a.draft!, entries)
    expect(b.draft).toBe('second')
    const c = navStep(b.state, 'up', b.draft!, entries)
    expect(c.draft).toBe('first')
    const d = navStep(c.state, 'up', c.draft!, entries)
    expect(d.draft).toBeNull() // 已在最旧，不动
    expect(d.state).toEqual(c.state)
  })
  it('down moves forward; past newest restores liveDraft and deactivates', () => {
    const a = navStep(IDLE, 'up', 'typing', entries)
    const b = navStep(a.state, 'down', a.draft!, entries)
    expect(b.draft).toBe('third')
    const c = navStep(b.state, 'down', b.draft!, entries)
    expect(c.draft).toBe('typing')
    expect(c.state).toEqual(IDLE)
  })
  it('down on idle returns null draft (pass through)', () => {
    const r = navStep(IDLE, 'down', '', entries)
    expect(r.draft).toBeNull()
  })
  it('restores the live draft as-is when it was empty', () => {
    const a = navStep(IDLE, 'up', '', entries)
    const c = navStep(a.state, 'down', a.draft!, entries)
    expect(c.draft).toBe('')
    expect(c.state).toEqual(IDLE)
  })
  it('resets when entries changed since activation (a send happened)', () => {
    const a = navStep(IDLE, 'up', 'typing', entries)
    // 发送后新消息在列表末尾（=最新），旧列表整体前移
    const fresh = [...entries, 'zero']
    const r = navStep(a.state, 'down', a.draft!, fresh)
    expect(r.state).toEqual(IDLE) // 旧 entries 弃用 → 按新 entries 从未激活处理
    expect(r.draft).toBeNull() // down 未激活 → 放行
    const r2 = navStep(a.state, 'up', a.draft!, fresh)
    expect(r2.draft).toBe('zero') // up 未激活 → 按新列表激活
    expect(r2.state.liveDraft).toBe(a.draft!)
  })
})

describe('navInterrupt / navReset', () => {
  it('interrupt deactivates while keeping entries', () => {
    const a = navStep(IDLE, 'up', 'typing', ['x', 'y'])
    const s = navInterrupt(a.state)
    expect(s.cursor).toBeNull()
    expect(s.liveDraft).toBe('')
    expect(s.entries).toEqual(['x', 'y'])
  })
  it('reset returns a fresh idle state', () => {
    expect(navReset()).toEqual(IDLE)
  })
})
