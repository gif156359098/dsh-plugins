import { describe, expect, it } from 'vitest'
import { createHistoryHandler, parseLimit } from '../src/api.js'

const entry = (seq: number, text: string) => ({ seq, time: seq * 1000, turn: 1, text })

describe('parseLimit', () => {
  it('空 → fallback；合法整数 → 原值；非法 → undefined', () => {
    expect(parseLimit(null, 256)).toBe(256)
    expect(parseLimit('', 256)).toBe(256)
    expect(parseLimit('50', 256)).toBe(50)
    expect(parseLimit('0', 256)).toBeUndefined()
    expect(parseLimit('-1', 256)).toBeUndefined()
    expect(parseLimit('abc', 256)).toBeUndefined()
    expect(parseLimit('1.5', 256)).toBeUndefined()
  })
})

describe('createHistoryHandler', () => {
  const mkUrl = (qs: string) => new Request(`http://test/api/dsh-input-history${qs}`)

  it('200：返回最近 limit 条（旧→新）+ total + hasMore:false', async () => {
    const entries = [entry(1, 'a'), entry(2, 'b'), entry(3, 'c')]
    const handler = createHistoryHandler({ entriesOf: () => entries })
    const res = await handler(mkUrl('?sessionId=s1&limit=2'))
    expect(res.status).toBe(200)
    const body = (await res.json()) as {
      entries: { seq: number; text: string }[]
      total: number
      hasMore: boolean
    }
    expect(body.entries.map((e) => e.text)).toEqual(['b', 'c'])
    expect(body.total).toBe(3)
    expect(body.hasMore).toBe(false)
  })

  it('400：缺 sessionId / limit 非法', async () => {
    const handler = createHistoryHandler({ entriesOf: () => [] })
    expect((await handler(mkUrl(''))).status).toBe(400)
    expect((await handler(mkUrl('?sessionId=s1&limit=abc'))).status).toBe(400)
    expect((await handler(mkUrl('?sessionId=s1&limit=0'))).status).toBe(400)
  })

  it('404：会话未建索引（entriesOf → undefined）', async () => {
    const handler = createHistoryHandler({ entriesOf: () => undefined })
    expect((await handler(mkUrl('?sessionId=missing'))).status).toBe(404)
  })

  it('500：entriesOf 抛异常', async () => {
    const handler = createHistoryHandler({
      entriesOf: () => {
        throw new Error('boom')
      },
    })
    expect((await handler(mkUrl('?sessionId=s1'))).status).toBe(500)
  })

  it('maxEntries clamp：limit 超过上限 → 默认为上限；thunk 动态生效', async () => {
    const entries = Array.from({ length: 10 }, (_, i) => entry(i + 1, `m${i + 1}`))
    const handler = createHistoryHandler({ entriesOf: () => entries, maxEntries: () => 4 })
    const res = await handler(mkUrl('?sessionId=s1&limit=999'))
    const body = (await res.json()) as { entries: unknown[] }
    expect(body.entries.length).toBe(4)
    // thunk 变化即时生效
    const handler2 = createHistoryHandler({ entriesOf: () => entries, maxEntries: () => 64 })
    const res2 = await handler2(mkUrl('?sessionId=s1&limit=999'))
    expect(((await res2.json()) as { entries: unknown[] }).entries.length).toBe(10)
  })
})
