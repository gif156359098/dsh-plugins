import { describe, expect, it } from 'vitest'
import { extract, type EventLike } from '../src/source/extract'

const FIXED = Date.UTC(2026, 8, 28, 4, 0, 0)

function msg(
  seq: number,
  time: number,
  provider: string,
  model: string,
  usage: Record<string, unknown>,
): EventLike {
  return {
    seq,
    time,
    type: 'assistant/message',
    data: { message: { source: { kind: 'model', provider, model } }, usage },
  }
}

const header = { id: 's', createdAt: FIXED, delegationDepth: 0 }

describe('extract 硬规则（spec §6）', () => {
  it('规则 1：只认 assistant/message，compaction/summary 的 usage 不计', () => {
    const r = extract({
      sessionId: 's',
      header,
      inheritedEventCount: 0,
      events: [
        msg(0, FIXED, 'p', 'm', { inputTokens: 10, outputTokens: 1 }),
        {
          seq: 1,
          time: FIXED,
          type: 'compaction/summary',
          data: { usage: { inputTokens: 9999, outputTokens: 9999 } },
        },
      ],
    })
    expect(r.rows).toHaveLength(1)
    expect(r.rows[0].input).toBe(10)
  })

  it('规则 2 + Review Focus #4：按每条消息自身 source 归属，A→B→A 不倒灌', () => {
    const r = extract({
      sessionId: 's',
      header,
      inheritedEventCount: 0,
      events: [
        msg(0, FIXED, 'A', 'm1', { inputTokens: 1 }),
        msg(1, FIXED + 1000, 'B', 'm2', { inputTokens: 2 }),
        msg(2, FIXED + 2000, 'A', 'm1', { inputTokens: 4 }),
      ],
    })
    expect(r.rows.map((x) => x.provider + '/' + x.model + '/' + x.input)).toEqual([
      'A/m1/1',
      'B/m2/2',
      'A/m1/4',
    ])
  })

  it('规则 2：source.kind 非 model 或 provider/model 为空 ⇒ failReason=corrupt 且不产出该行', () => {
    const r = extract({
      sessionId: 's',
      header,
      inheritedEventCount: 0,
      events: [
        {
          seq: 0,
          time: FIXED,
          type: 'assistant/message',
          data: {
            message: { source: { kind: 'user', provider: 'p', model: 'm' } },
            usage: { inputTokens: 5 },
          },
        },
        {
          seq: 1,
          time: FIXED,
          type: 'assistant/message',
          data: {
            message: { source: { kind: 'model', provider: '', model: 'm' } },
            usage: { inputTokens: 5 },
          },
        },
      ],
    })
    expect(r.rows).toHaveLength(0)
    expect(r.failReason).toBe('corrupt')
  })

  it('规则 3：只计 seq >= inheritedEventCount，且 child 自己的行必须计', () => {
    const r = extract({
      sessionId: 'child',
      header: {
        id: 'child',
        createdAt: FIXED,
        delegationDepth: 1,
        parentSession: 'parent',
        isSeeded: true,
      },
      inheritedEventCount: 2,
      events: [
        msg(0, FIXED, 'p', 'm', { inputTokens: 1000 }),
        msg(1, FIXED + 1, 'p', 'm', { inputTokens: 2000 }),
        msg(2, FIXED + 2, 'p', 'm', { inputTokens: 7 }),
        msg(3, FIXED + 3, 'p', 'm', { inputTokens: 3 }),
      ],
    })
    expect(r.rows).toHaveLength(2)
    expect(r.rows.reduce((a, x) => a + x.input, 0)).toBe(10)
    expect(r.inheritedRows).toBe(2)
    expect(r.meta.isSubagent).toBe(true)
    expect(r.meta.parentSession).toBe('parent')
  })

  it('规则 4 + Review Focus #3：usage 缺失不产生行；非数字字段计 0 且不抛', () => {
    const r = extract({
      sessionId: 's',
      header,
      inheritedEventCount: 0,
      events: [
        {
          seq: 0,
          time: FIXED,
          type: 'assistant/message',
          data: { message: { source: { kind: 'model', provider: 'p', model: 'm' } } },
        },
        msg(1, FIXED, 'p', 'm', {
          inputTokens: null,
          outputTokens: '9',
          cacheReadTokens: Number.NaN,
          cacheWriteTokens: -3,
        }),
      ],
    })
    expect(r.rows).toHaveLength(1)
    expect(r.rows[0].input).toBe(0)
    expect(r.rows[0].output).toBe(0)
    expect(r.rows[0].cacheRead).toBe(0)
    expect(r.rows[0].cacheWrite).toBe(0)
    expect(Number.isNaN(r.rows[0].time)).toBe(false)
  })

  it('规则 5：totalTokens 与分量和不一致时计 warning，且不参与累加', () => {
    const r = extract({
      sessionId: 's',
      header,
      inheritedEventCount: 0,
      events: [
        msg(0, FIXED, 'p', 'm', {
          inputTokens: 1,
          cacheReadTokens: 2,
          outputTokens: 3,
          totalTokens: 999,
        }),
      ],
    })
    expect(r.warnings).toBe(1)
    expect(r.rows[0].input).toBe(1)
  })

  it('规则 5：totalTokens 一致时不计 warning', () => {
    const r = extract({
      sessionId: 's',
      header,
      inheritedEventCount: 0,
      events: [
        msg(0, FIXED, 'p', 'm', {
          inputTokens: 1,
          cacheReadTokens: 2,
          outputTokens: 3,
          totalTokens: 6,
        }),
      ],
    })
    expect(r.warnings).toBe(0)
  })

  it('agg 按 (本地日, 本地时, provider, model) 聚合，count 正确', () => {
    const r = extract({
      sessionId: 's',
      header,
      inheritedEventCount: 0,
      events: [
        msg(0, FIXED, 'p', 'm', { inputTokens: 1 }),
        msg(1, FIXED + 1000, 'p', 'm', { inputTokens: 2 }),
        msg(2, FIXED, 'q', 'm', { inputTokens: 4 }),
      ],
    })
    const pm = r.agg.find((b) => b.provider === 'p' && b.model === 'm')
    expect(pm?.count).toBe(2)
    expect(pm?.input).toBe(3)
    expect(r.agg.find((b) => b.provider === 'q')?.input).toBe(4)
    expect(r.agg).toHaveLength(2)
  })
})
