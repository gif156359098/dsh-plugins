import { describe, expect, it } from 'vitest'
import { SessionSeq } from '@deepseek-ai/dsh-session'
import type { SessionEvent } from '@deepseek-ai/dsh-session/types'
import { InputIndexStore, buildIndex, emptyIndex, foldInto, textOf } from '../src/input-index.js'

/** 构造最小 user/message mock（duck + cast；仅 fold 消费的字段）。 */
function userMsg(
  seq: number,
  text: string | null,
  source: string,
  surfaceOp: 'append' | 'replace' = 'append',
): SessionEvent {
  const content = text === null ? [{ type: 'image' }] : [{ type: 'text', text }]
  const data = { content, source: { kind: source } }
  return {
    type: 'user/message',
    seq: SessionSeq(seq),
    time: seq * 1000,
    data,
    ...(surfaceOp === 'append'
      ? { surfaceOp: 'append' as const }
      : {
          surfaceOp: { op: 'replace' as const, startSeq: SessionSeq(0), endSeq: SessionSeq(seq) },
        }),
  } as unknown as SessionEvent
}
function turnStart(seq: number, turn: number): SessionEvent {
  return {
    type: 'turn/start',
    seq: SessionSeq(seq),
    time: seq * 1000,
    data: { turn },
  } as unknown as SessionEvent
}
function other(seq: number): SessionEvent {
  // v0.1.3（Session format v2）：assistant/chunk 已移除；无关事件样例用
  // v2 的 assistant/attempt（stream 载体，非 surface 事件）。
  return {
    type: 'assistant/attempt',
    seq: SessionSeq(seq),
    time: seq * 1000,
    data: { turn: 1, step: 1, stream: [] },
  } as unknown as SessionEvent
}

describe('textOf', () => {
  it('拼接 text 块（换行分隔）；跳过非 text/非字符串；非数组 → 空', () => {
    expect(
      textOf([{ type: 'text', text: 'a' }, { type: 'text', text: 'b' }, { type: 'image' }]),
    ).toBe('a\nb')
    expect(textOf('nope')).toBe('')
    expect(textOf(null)).toBe('')
  })
})

describe('foldInto 收录口径', () => {
  it('append + source.kind===user 收录（steering 同口径）', () => {
    const s = emptyIndex()
    foldInto(s, turnStart(0, 1))
    foldInto(s, userMsg(1, 'hello', 'user'))
    foldInto(s, userMsg(2, 'steer', 'user'))
    expect(s.entries.map((e) => e.text)).toEqual(['hello', 'steer'])
    expect(s.entries[0].turn).toBe(1)
  })
  it('context/plugin 注入不收录', () => {
    const s = emptyIndex()
    foldInto(s, userMsg(1, 'injected', 'context'))
    foldInto(s, userMsg(1, 'plugin', 'plugin'))
    expect(s.entries).toEqual([])
  })
  it('replace 副本（rewind/compaction checkpoint）不收录', () => {
    const s = emptyIndex()
    foldInto(s, userMsg(1, 'orig', 'user'))
    const after = foldInto(s, userMsg(2, 'replayer', 'user', 'replace'))
    expect(after.entries.map((e) => e.text)).toEqual(['orig'])
  })
  it('空/纯图片跳过', () => {
    const s = emptyIndex()
    foldInto(s, userMsg(1, null, 'user'))
    foldInto(s, userMsg(2, '  ', 'user'))
    expect(s.entries).toEqual([])
  })
  it('多 text 块换行拼接完整原文（不截断）', () => {
    const s = emptyIndex()
    foldInto(s, {
      type: 'user/message',
      seq: SessionSeq(1),
      time: 1,
      data: {
        content: [
          { type: 'text', text: 'a' },
          { type: 'text', text: 'b' },
        ],
        source: { kind: 'user' },
      },
      surfaceOp: 'append',
    } as unknown as SessionEvent)
    expect(s.entries[0].text).toBe('a\nb')
  })
  it('rewind 保留语义：assistant replace 不删除已收录条目', () => {
    const s = emptyIndex()
    foldInto(s, userMsg(1, 'keep', 'user'))
    foldInto(s, {
      type: 'assistant/message',
      seq: SessionSeq(2),
      time: 2,
      data: { message: { content: [{ type: 'text', text: 'rewound' }] } },
      surfaceOp: { op: 'replace', startSeq: SessionSeq(1), endSeq: SessionSeq(1) },
    } as unknown as SessionEvent)
    expect(s.entries.map((e) => e.text)).toEqual(['keep'])
  })
  it('无关事件返回同一引用', () => {
    const s = emptyIndex()
    const same = foldInto(s, other(1))
    expect(same).toBe(s)
  })
})

describe('buildIndex / InputIndexStore', () => {
  it('cold 构建含全量（顺序旧→新、turn 属主）', () => {
    const idx = buildIndex([
      turnStart(0, 10),
      userMsg(1, 'a', 'user'),
      turnStart(2, 11),
      userMsg(3, 'b', 'user'),
    ])
    expect(idx.entries.map((e) => e.text)).toEqual(['a', 'b'])
    expect(idx.entries.map((e) => e.turn)).toEqual([10, 11])
  })
  it('store：ensure/apply/replace/drop + LRU 上限', () => {
    const store = new InputIndexStore(2)
    store.apply('s1', userMsg(1, 'x', 'user'))
    store.apply('s2', userMsg(1, 'y', 'user'))
    store.apply('s3', userMsg(1, 'z', 'user')) // 触发 evict s1
    expect(store.entriesOf('s1')).toBeUndefined()
    expect(store.entriesOf('s2')?.map((e) => e.text)).toEqual(['y'])
    expect(store.entriesOf('s3')?.map((e) => e.text)).toEqual(['z'])
    // touch s2 后插入 s4 → evict s3
    store.entriesOf('s2')
    store.apply('s4', userMsg(1, 'w', 'user'))
    expect(store.entriesOf('s3')).toBeUndefined()
    expect(store.entriesOf('s4')?.map((e) => e.text)).toEqual(['w'])
    store.drop('s2')
    expect(store.entriesOf('s2')).toBeUndefined()
  })
})
