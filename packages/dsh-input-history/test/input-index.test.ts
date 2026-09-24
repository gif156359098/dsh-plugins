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
  it('emptyIndex 未冷构建、buildIndex 视为已构建（built 标记）', () => {
    expect(emptyIndex().built).toBe(false)
    expect(buildIndex([userMsg(1, 'a', 'user')]).built).toBe(true)
  })
})

// 2026-09-23 事故钉子（桌面壳实测）：
// 会话在**插件订阅之后**被 host 加载（桌面壳恢复上次会话）时，
//   session/created / 首个增量事件 → ensure() → 建出一个空索引，
// 而官方语义是「已落盘的存量事件不在 session/event 上重放」
//（dsh-session：seed 事件不发布、restored Session 自存量前缀之后开始）⇒
// 旧实现只判断「索引是否存在」，于是永久只含 host 启动后用户发的那些输入：
// 实测 39eddff1 真实 7 条只返回 2 条、b6835b92 真实 5 条返回 0 条。
describe('InputIndexStore.resolve：索引存在但未冷构建时必须补建', () => {
  it('ensure 建出的空索引 + 增量事件 → 查询时补全存量（事故现场）', () => {
    const store = new InputIndexStore()
    store.ensure('s1') // session/created
    store.apply('s1', userMsg(100, 'sent-after-plugin', 'user')) // 增量
    expect(store.needsBuild('s1')).toBe(true)
    expect(store.entriesOf('s1')?.map((e) => e.text)).toEqual(['sent-after-plugin'])
    const full = [
      userMsg(1, 'old-1', 'user'),
      userMsg(2, 'old-2', 'user'),
      userMsg(100, 'sent-after-plugin', 'user'),
    ]
    expect(store.resolve('s1', () => full)?.map((e) => e.text)).toEqual([
      'old-1',
      'old-2',
      'sent-after-plugin',
    ])
    expect(store.needsBuild('s1')).toBe(false)
  })
  it('已冷构建 → 不再取事件（calls=0），增量照常追加', () => {
    const store = new InputIndexStore()
    store.replace('s1', [userMsg(1, 'a', 'user')])
    let calls = 0
    expect(
      store
        .resolve('s1', () => {
          calls += 1
          return [userMsg(1, 'a', 'user')]
        })
        ?.map((e) => e.text),
    ).toEqual(['a'])
    expect(calls).toBe(0)
    store.apply('s1', userMsg(2, 'b', 'user'))
    expect(store.entriesOf('s1')?.map((e) => e.text)).toEqual(['a', 'b'])
  })
  it('无索引且拿不到会话（host 尚未加载）→ undefined（路由 404，客户端退避重试）', () => {
    expect(new InputIndexStore().resolve('missing', () => undefined)).toBeUndefined()
  })
  it('无索引但拿得到会话（插件晚于会话启动）→ 冷构建', () => {
    const store = new InputIndexStore()
    expect(store.resolve('s1', () => [userMsg(1, 'x', 'user')])?.map((e) => e.text)).toEqual(['x'])
  })
  it('有索引但拿不到会话 → 退回现有条目（不把可用数据降级成 404）', () => {
    const store = new InputIndexStore()
    store.apply('s1', userMsg(1, 'live', 'user'))
    expect(store.resolve('s1', () => undefined)?.map((e) => e.text)).toEqual(['live'])
  })
  it('取事件抛异常 → 退回现有条目，异常不外泄给路由', () => {
    const store = new InputIndexStore()
    store.ensure('s1')
    expect(
      store.resolve('s1', () => {
        throw new Error('boom')
      }),
    ).toEqual([])
  })
})
