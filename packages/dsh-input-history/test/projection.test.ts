/**
 * host 投影单元「dshInputHistory」的纯函数单测：fold 收录、过滤与保留语义。
 * 全部为纯函数输入/输出断言，无 DOM / 无会话运行时。
 */
import { describe, expect, it } from 'vitest'
import { SessionSeq } from '@deepseek-ai/dsh-session/types'
import type { SessionEvent } from '@deepseek-ai/dsh-session'
import { foldState, textOf, dshInputHistoryProjection } from '../src/projection.js'
import { type InputHistoryState } from '../src/client/projection-types.js'

/** 最小事件构造：seq 必须用 SessionSeq 品牌包装（AGENTS.md alpha.4 教训）。 */
function ev(partial: Record<string, unknown>): SessionEvent {
  return {
    seq: SessionSeq(0),
    time: 0,
    ...partial,
  } as unknown as SessionEvent
}

function userMessage(seq: number, content: unknown, sourceKind: string = 'user'): SessionEvent {
  return ev({
    type: 'user/message',
    seq: SessionSeq(seq),
    time: seq * 1000,
    data: { source: { kind: sourceKind }, content },
    surfaceOp: 'append',
  })
}

function start(): InputHistoryState {
  return { entries: [], currentTurn: 0 }
}

describe('textOf', () => {
  it('拼接多个 text 块并以换行分隔', () => {
    const text = textOf([
      { type: 'text', text: '第一段' },
      { type: 'text', text: '代码' },
    ])
    expect(text).toBe('第一段\n代码')
  })

  it('跳过非 text 块（图片/工具）并保留纯文本', () => {
    const text = textOf([
      { type: 'text', text: '你好' },
      { type: 'image', image: 'x' },
      { type: 'text', text: '世界' },
    ])
    expect(text).toBe('你好\n世界')
  })

  it('空数组/非数组/缺失文本返回空串', () => {
    expect(textOf([])).toBe('')
    expect(textOf(null)).toBe('')
    expect(textOf([{ type: 'text' }])).toBe('')
    expect(textOf([{ type: 'image' }])).toBe('')
  })
})

describe('foldState', () => {
  it('收录 append-origin 的 user 消息（含 steering 同口径），保留完整文本', () => {
    const s1 = foldState(start(), userMessage(1, [{ type: 'text', text: '你好，DSH' }]))
    expect(s1.entries).toHaveLength(1)
    expect(s1.entries[0]).toMatchObject({
      seq: 1,
      time: 1000,
      turn: 0,
      kind: 'user',
      text: '你好，DSH',
    })
    // 第二条（steering 同为 source.kind === 'user' 口径）
    const s2 = foldState(s1, userMessage(2, [{ type: 'text', text: '继续' }]))
    expect(s2.entries).toHaveLength(2)
    expect(s2.entries[1].text).toBe('继续')
  })

  it('排除非 user 来源的注入消息（context/plugin/tool）', () => {
    for (const kind of ['context', 'plugin', 'tool', 'system']) {
      const s = foldState(start(), userMessage(1, [{ type: 'text', text: '注入' }], kind))
      expect(s.entries).toHaveLength(0)
    }
  })

  it('过滤 replace 副本与缺失 surfaceOp 的消息（append-origin 规则）', () => {
    const replaceCopy = userMessage(1, [{ type: 'text', text: '重放' }])
    ;(replaceCopy as { surfaceOp?: unknown }).surfaceOp = {
      op: 'replace',
      start: SessionSeq(0),
      end: SessionSeq(1),
    }
    const s1 = foldState(start(), replaceCopy)
    expect(s1.entries).toHaveLength(0)
    const missing = userMessage(2, [{ type: 'text', text: '无标记' }])
    delete (missing as { surfaceOp?: unknown }).surfaceOp
    const s2 = foldState(start(), missing)
    expect(s2.entries).toHaveLength(0)
  })

  it('空文本/纯图片输入不产生条目', () => {
    const s1 = foldState(start(), userMessage(1, []))
    const s2 = foldState(s1, userMessage(2, [{ type: 'image', image: 'x' }]))
    const s3 = foldState(s2, userMessage(3, [{ type: 'text', text: '   ' }]))
    expect(s3.entries).toHaveLength(0)
  })

  it('多 text 块按换行拼接为完整文本', () => {
    const s = foldState(
      start(),
      userMessage(1, [
        { type: 'text', text: '开头' },
        { type: 'text', text: '代码块' },
      ]),
    )
    expect(s.entries[0].text).toBe('开头\n代码块')
  })

  it('turn 归属：turn/start 更新属主，首个事件前为 0 哨兵', () => {
    const s1 = foldState(start(), ev({ type: 'turn/start', seq: SessionSeq(1), data: { turn: 5 } }))
    expect(s1.currentTurn).toBe(5)
    const s2 = foldState(s1, userMessage(2, [{ type: 'text', text: '第五条' }]))
    expect(s2.entries[0].turn).toBe(5)
    // 首个 turn/start 之前（直接 user/message）turn 记 0
    const s3 = foldState(start(), userMessage(1, [{ type: 'text', text: '早期' }]))
    expect(s3.entries[0].turn).toBe(0)
  })

  it('rewind 保留语义：assistant/message surface replace 不删除已收录条目', () => {
    const s1 = foldState(start(), userMessage(1, [{ type: 'text', text: '被裁输入' }]))
    expect(s1.entries).toHaveLength(1)
    const rw = ev({
      type: 'assistant/message',
      seq: SessionSeq(2),
      data: { message: { content: [{ type: 'text', text: '空' }] } },
      surfaceOp: { op: 'replace', start: SessionSeq(0), end: SessionSeq(1) },
      sourceEventSeqs: [SessionSeq(1)],
    })
    const s2 = foldState(s1, rw)
    expect(s2).toBe(s1) // 同引用：不变化
    expect(s2.entries).toHaveLength(1)
    expect(s2.entries[0].text).toBe('被裁输入')
  })

  it('无关事件（chunk/tool/边界）返回同一 state 引用', () => {
    const base = foldState(start(), userMessage(1, [{ type: 'text', text: 'a' }]))
    const unrelated = [
      ev({ type: 'assistant/delta', seq: SessionSeq(2), data: {} }),
      ev({ type: 'tool/call', seq: SessionSeq(3), data: {} }),
      ev({ type: 'session/end', seq: SessionSeq(4) }),
    ]
    for (const e of unrelated) {
      expect(foldState(base, e)).toBe(base)
    }
  })
})

describe('dshInputHistoryProjection 定义', () => {
  it('键名与 wire 视图形状正确（view = 条目数组）', () => {
    expect(dshInputHistoryProjection.key).toBe('dshInputHistory')
    expect(dshInputHistoryProjection.stateVersion).toBe(1)
    const init = dshInputHistoryProjection.init()
    expect(init).toEqual({ entries: [], currentTurn: 0 })
    const s = foldState(start(), userMessage(1, [{ type: 'text', text: 'x' }]))
    const view = dshInputHistoryProjection.wire.view(s)
    expect(view).toHaveLength(1)
    expect((view as unknown[])[0]).toMatchObject({ text: 'x' })
  })
})
