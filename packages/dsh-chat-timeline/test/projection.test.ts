import { describe, expect, it } from 'vitest'
import type { SessionEvent } from '@deepseek-ai/dsh-session'
import { dropShadowedMessages, textOf, timelineProjection } from '../src/projection.js'
import type { TimelineProjection } from '../src/client/projection-types.js'

/** 构造 user/message 事件（source.kind 可定制，模拟插件/工具注入）。 */
function userEvent(
  seq: number,
  text: string,
  sourceKind: string = 'user',
  id: string = `msg-${seq}`,
): SessionEvent {
  return {
    type: 'user/message',
    seq,
    time: seq * 1000,
    surfaceOp: 'append',
    sourceEventSeqs: [seq - 1],
    data: {
      id,
      role: 'user',
      content: [{ type: 'text', text }],
      source: { kind: sourceKind },
    },
  } as unknown as SessionEvent
}

/** 构造 assistant/message 事件（带 surface replace，模拟回退剪除）。 */
function replaceEvent(seq: number, shadowed: number[]): SessionEvent {
  return {
    type: 'assistant/message',
    seq,
    time: seq * 1000,
    surfaceOp: { op: 'replace', start: 1, end: 2 },
    sourceEventSeqs: shadowed,
    data: {
      turn: 1,
      step: 1,
      message: {
        id: `a-${seq}`,
        role: 'assistant',
        content: [],
        source: { kind: 'model', provider: 'test', model: 'test' },
      },
    },
  } as unknown as SessionEvent
}

const empty = (): TimelineProjection => ({ messages: [] })

describe('textOf', () => {
  it('拼接核心 ContentBlock 文本并截断 80 字符', () => {
    expect(
      textOf([
        { type: 'text', text: '  hello ' },
        { type: 'text', text: 'world' },
      ]),
    ).toBe('hello world')
    const long = 'x'.repeat(100)
    expect(textOf([{ type: 'text', text: long }])).toBe('x'.repeat(80))
  })

  it('非数组/非 text 块返回空', () => {
    expect(textOf(undefined)).toBe('')
    expect(textOf([{ type: 'tool', name: 'x' }])).toBe('')
    expect(textOf('plain')).toBe('')
  })
})

describe('timelineProjection.apply', () => {
  it('user/message（source.kind=user）追加条目', () => {
    const state = timelineProjection.apply(empty(), userEvent(3, '第一条'))
    expect(state.messages).toEqual([{ seq: 3, time: 3000, text: '第一条', id: 'msg-3' }])
  })

  it('插件/工具注入的 user/message（source.kind≠user）忽略', () => {
    const state = empty()
    const next = timelineProjection.apply(state, userEvent(3, '任务完成', 'plugin'))
    expect(next).toBe(state) // 未变化：返回同一引用（零下游工作）
    expect(state.messages).toEqual([])
  })

  it('无关事件返回同一引用', () => {
    const state = empty()
    const next = timelineProjection.apply(state, {
      type: 'turn/start',
      seq: 1,
      time: 1000,
      data: { turn: 1 },
    } as unknown as SessionEvent)
    expect(next).toBe(state)
  })

  it('assistant/message surface replace 移除被剪掉的用户消息', () => {
    const state = timelineProjection.apply(empty(), userEvent(1, 'a'))
    const withSecond = timelineProjection.apply(state, userEvent(2, 'b'))
    expect(withSecond.messages.map((m) => m.seq)).toEqual([1, 2])
    // 回退：replace 剪掉 seq 1、2 → 索引同步移除
    const after = timelineProjection.apply(withSecond, replaceEvent(9, [1, 2]))
    expect(after.messages).toEqual([])
  })

  it('非 replace 的 assistant/message 不影响索引', () => {
    const state = timelineProjection.apply(empty(), userEvent(1, 'a'))
    const ev = replaceEvent(9, [1]) as SessionEvent & { surfaceOp?: unknown }
    ev.surfaceOp = 'append'
    const after = timelineProjection.apply(state, ev)
    expect(after.messages).toEqual([{ seq: 1, time: 1000, text: 'a', id: 'msg-1' }])
  })
})

describe('dropShadowedMessages', () => {
  it('仅删除命中 sourceEventSeqs 的条目', () => {
    const state: TimelineProjection = {
      messages: [
        { seq: 1, time: 1, text: 'a' },
        { seq: 2, time: 2, text: 'b' },
        { seq: 3, time: 3, text: 'c' },
      ],
    }
    const ev = replaceEvent(9, [2])
    const next = dropShadowedMessages(state, ev)
    expect(next.messages.map((m) => m.seq)).toEqual([1, 3])
  })

  it('无命中时返回同一引用', () => {
    const state: TimelineProjection = { messages: [{ seq: 1, time: 1, text: 'a' }] }
    expect(dropShadowedMessages(state, replaceEvent(9, [99]))).toBe(state)
  })

  it('非 replace 事件直接返回', () => {
    const state: TimelineProjection = { messages: [{ seq: 1, time: 1, text: 'a' }] }
    const ev = replaceEvent(9, [1]) as SessionEvent & { surfaceOp?: unknown }
    ev.surfaceOp = 'append'
    expect(dropShadowedMessages(state, ev)).toBe(state)
  })
})

describe('timelineProjection 声明', () => {
  it('stateVersion 为非负整数（持久化缓存版本）', () => {
    expect(Number.isInteger(timelineProjection.stateVersion)).toBe(true)
    expect(timelineProjection.stateVersion >= 0).toBe(true)
  })

  it('stateSchema 校验合法/非法状态', () => {
    expect(timelineProjection.stateSchema.safeParse({ messages: [] }).success).toBe(true)
    expect(
      timelineProjection.stateSchema.safeParse({
        messages: [{ seq: 1, time: 2, text: 'x', id: 'i' }],
      }).success,
    ).toBe(true)
    expect(timelineProjection.stateSchema.safeParse({ messages: [{ seq: 'bad' }] }).success).toBe(
      false,
    )
  })

  it('key 与 client 常量一致', () => {
    expect(timelineProjection.key).toBe('dshChatTimeline')
  })
})
