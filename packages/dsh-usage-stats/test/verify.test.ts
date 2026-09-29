import { describe, expect, it } from 'vitest'
import { verifySample, type OfficialReader } from '../src/source/verify'

const msg = (seq: number, input: number) => ({
  seq,
  time: 1,
  type: 'assistant/message',
  data: {
    message: { source: { kind: 'model', provider: 'p', model: 'm' } },
    usage: { inputTokens: input },
  },
})

function reader(rows: Record<string, number>): OfficialReader {
  return {
    read: async (id) => ({
      header: { id, createdAt: 1, delegationDepth: 0 },
      inheritedEventCount: 0,
      events: Array.from({ length: rows[id] ?? 0 }, (_, i) => msg(i, 1)),
    }),
  }
}

const candidates = [
  { id: 'a', generation: 3 },
  { id: 'b', generation: 4 },
  { id: 'c', generation: 0 }, // v0：官方多半读不了，只被排到最后，count 够时仍会被抽到
]

/** 自读侧的行数（缺省 0）。 */
const mine = (rows: Record<string, number>) => (id: string) => rows[id] ?? 0

describe('verifySample（spec §7.2b：官方抽样校验）', () => {
  it('reader 缺席时全部跳过并给出说明，绝不抛', async () => {
    const r = await verifySample(null, candidates, () => 1)
    expect(r.checked).toBe(0)
    expect(r.skipped).toBe(3)
    expect(r.note).toBe('official backend unavailable')
  })

  it('一致时 checked 增加、mismatched 为空（count 够时 v0 也会被抽到）', async () => {
    const r = await verifySample(reader({ a: 2, b: 3 }), candidates, mine({ a: 2, b: 3 }))
    expect(r.checked).toBe(3)
    expect(r.mismatched).toEqual([])
    expect(r.note).toBeUndefined()
  })

  it('不一致时逐条记录，不静默采信任何一边', async () => {
    const r = await verifySample(reader({ a: 2, b: 3 }), candidates, mine({ a: 99, b: 3 }))
    expect(r.mismatched).toEqual([{ id: 'a', mine: 99, official: 2 }])
  })

  it('单个会话读取抛错只计 skipped，不中断其余', async () => {
    const flaky: OfficialReader = {
      read: async (id) => {
        if (id === 'a') throw new Error('boom')
        return {
          header: { id, createdAt: 1, delegationDepth: 0 },
          inheritedEventCount: 0,
          events: [msg(0, 1)],
        }
      },
    }
    const r = await verifySample(flaky, candidates, () => 1)
    expect(r.skipped).toBe(1)
    expect(r.checked).toBe(2)
  })

  it('只抽样 count 个，且优先非 v0（v0 官方必拒，抽了也是白抽）', async () => {
    const picked: string[] = []
    const spy: OfficialReader = {
      read: async (id) => {
        picked.push(id)
        return {
          header: { id, createdAt: 1, delegationDepth: 0 },
          inheritedEventCount: 0,
          events: [],
        }
      },
    }
    await verifySample(spy, candidates, () => 0, 1)
    expect(picked).toEqual(['a'])
  })

  it('count=0 时什么都不查，但不把候选当 skipped 之外的状态', async () => {
    const r = await verifySample(reader({ a: 1 }), candidates, () => 1, 0)
    expect(r.checked).toBe(0)
    expect(r.mismatched).toEqual([])
  })
})
