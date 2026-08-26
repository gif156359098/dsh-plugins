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
  // 核心 ContentBlock 真实结构：type: 'text'（不是 UI 层的 kind）
  content: text === undefined ? [] : [{ type: 'text', text }],
})

describe('previewOf', () => {
  it('拼接核心 ContentBlock（type: text），空白折叠', () => {
    expect(
      previewOf([
        { type: 'text', text: '  a  ' },
        { type: 'text', text: 'b' },
      ]),
    ).toBe('a b')
  })

  it('兼容 UI 分类层 AssistantBlock（kind: text）', () => {
    expect(previewOf([{ kind: 'text', text: 'hi' }])).toBe('hi')
  })

  it('非 text 块忽略', () => {
    expect(previewOf([{ type: 'tool' }, { type: 'text', text: 'hi' }])).toBe('hi')
  })

  it('空/缺失返回空串', () => {
    expect(previewOf(undefined)).toBe('')
    expect(previewOf([])).toBe('')
  })

  it('超 80 字符截断加省略号', () => {
    const long = 'x'.repeat(100)
    const out = previewOf([{ type: 'text', text: long }])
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
  const centers = [
    { seq: 1, center: 0 },
    { seq: 2, center: 400 },
    { seq: 3, center: 800 },
  ]

  it('选距视口 40% 线最近的条目（600px 视口 → 线 240）', () => {
    expect(pickCurrentSeq(centers, 600)).toBe(2)
  })

  it('视口外条目也可选中（无可视区过滤）', () => {
    // 线 320：dist 320/80/480 → seq 2（center 400 在视口内）
    expect(pickCurrentSeq(centers, 800)).toBe(2)
    // 线 780：dist 780/380/20 → seq 3（center 800 在视口外）
    expect(pickCurrentSeq(centers, 1950)).toBe(3)
  })

  it('空输入返回 null', () => {
    expect(pickCurrentSeq([], 500)).toBeNull()
  })
})
