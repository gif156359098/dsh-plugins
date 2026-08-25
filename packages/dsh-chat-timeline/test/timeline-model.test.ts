import { describe, expect, it } from 'vitest'
import {
  extractTimeline,
  pickCurrentSeq,
  previewOf,
  type ConversationNodeLike,
} from '../src/client/timeline-model.js'

const node = (kind: string, seq: number, text?: string): ConversationNodeLike => ({
  kind,
  seq,
  time: seq * 1000,
  content: text === undefined ? [] : [{ kind: 'text', text }],
})

describe('previewOf', () => {
  it('拼接 text 块，空白折叠', () => {
    expect(
      previewOf([
        { kind: 'text', text: '  a  ' },
        { kind: 'text', text: 'b' },
      ]),
    ).toBe('a b')
  })

  it('非 text 块忽略', () => {
    expect(previewOf([{ kind: 'tool' }, { kind: 'text', text: 'hi' }])).toBe('hi')
  })

  it('空/缺失返回空串', () => {
    expect(previewOf(undefined)).toBe('')
    expect(previewOf([])).toBe('')
  })

  it('超 80 字符截断加省略号', () => {
    const long = 'x'.repeat(100)
    const out = previewOf([{ kind: 'text', text: long }])
    expect(out.length).toBe(81)
    expect(out.endsWith('…')).toBe(true)
  })
})

describe('extractTimeline', () => {
  it('只保留 user/steering，按 seq 升序', () => {
    const nodes = [
      node('assistant', 3, 'a'),
      node('user', 4, 'hi'),
      node('steering', 5, 'wait'),
      node('tool-call', 6, 't'),
      node('user', 2, 'first'),
    ]
    expect(extractTimeline(nodes).map((e) => e.seq)).toEqual([2, 4, 5])
  })

  it('preview 与 time 正确', () => {
    const [e] = extractTimeline([node('user', 7, 'hello')])
    expect(e).toEqual({ seq: 7, time: 7000, preview: 'hello' })
  })

  it('空会话返回空数组', () => {
    expect(extractTimeline([])).toEqual([])
  })
})

describe('pickCurrentSeq', () => {
  const tops = [
    { seq: 1, top: 0 },
    { seq: 2, top: 400 },
    { seq: 3, top: 800 },
  ]

  it('选视口内最靠下的条目', () => {
    expect(pickCurrentSeq(tops, 100, 600)).toBe(2) // 视口 [100, 700]
  })

  it('视口内无条目返回 null', () => {
    expect(pickCurrentSeq(tops, 900, 100)).toBeNull()
  })

  it('空输入返回 null', () => {
    expect(pickCurrentSeq([], 0, 500)).toBeNull()
  })
})
