import { describe, expect, it, vi } from 'vitest'
import { Recorder, usageToRow } from '../src/recorder'
import { SessionSeq, type SessionEvent } from '@deepseek-ai/dsh-session'

const ev = (type: string, data: unknown, time = 1000): SessionEvent =>
  // 0.1.5：SessionEvent 为按 type 判定的精确 discriminant union，mock 整体断言（同 input-index.test.ts 约定）
  ({
    type: type as SessionEvent['type'],
    // 0.1.2-alpha.4：SessionEvent.seq 从 number 变为 SessionSeq 品牌类型（强类型区分）
    seq: SessionSeq(1),
    time,
    data,
  }) as SessionEvent

const session = { id: 'session-a' }

const usageMsg = ev('assistant/message', {
  turn: 1,
  step: 1,
  message: { role: 'assistant', content: [] },
  // v0.1.3（Session format v2）：assistant/message 必填嵌入流字段。
  stream: [],
  usage: { inputTokens: 100, outputTokens: 50, cacheReadTokens: 20, reasoningTokens: 5 },
})

describe('usageToRow', () => {
  it('maps usage to a ledger row', () => {
    const row = usageToRow(
      's1',
      1234,
      { provider: 'deepseek', model: 'm1' },
      { inputTokens: 10, outputTokens: 5 },
    )
    expect(row).toMatchObject({
      v: 1,
      time: 1234,
      session: 's1',
      provider: 'deepseek',
      model: 'm1',
      input: 10,
      cacheRead: 0,
      output: 5,
      reasoning: 0,
      cacheWrite: 0,
    })
  })
  it('returns null without usage', () => {
    expect(usageToRow('s1', 1, { provider: 'deepseek', model: 'm1' }, undefined)).toBeNull()
  })
})

describe('Recorder', () => {
  it('records assistant/message rows with the current model mapping', () => {
    const rows: unknown[] = []
    const r = new Recorder({
      isEnabled: () => true,
      ledger: {
        append: async (row: unknown) => {
          rows.push(row)
          return true
        },
      } as never,
    })
    r.handleEvent(
      session as never,
      ev('request/header', {
        header: { config: { provider: 'deepseek', model: 'deepseek-v4-flash' } },
        reason: 'initial',
      }),
    )
    r.handleEvent(session as never, usageMsg)
    expect(rows).toHaveLength(1)
    expect(rows[0]).toMatchObject({
      session: 'session-a',
      provider: 'deepseek',
      model: 'deepseek-v4-flash',
      time: 1000,
      input: 100,
      cacheRead: 20,
      output: 50,
      reasoning: 5,
    })
  })
  it('updates the mapping on request/context', () => {
    const rows: unknown[] = []
    const r = new Recorder({
      isEnabled: () => true,
      ledger: {
        append: async (row: unknown) => {
          rows.push(row)
          return true
        },
      } as never,
    })
    r.handleEvent(
      session as never,
      ev('request/context', { provider: 'deepseek', model: 'deepseek-v4-pro' }),
    )
    r.handleEvent(session as never, usageMsg)
    expect(rows[0]).toMatchObject({ provider: 'deepseek', model: 'deepseek-v4-pro' })
  })
  it('does not write when disabled', () => {
    const rows: unknown[] = []
    const r = new Recorder({
      isEnabled: () => false,
      ledger: {
        append: async (row: unknown) => {
          rows.push(row)
          return true
        },
      } as never,
    })
    r.handleEvent(session as never, usageMsg)
    expect(rows).toHaveLength(0)
  })
  it('skips events without usage and other event types', () => {
    const rows: unknown[] = []
    const r = new Recorder({
      isEnabled: () => true,
      ledger: {
        append: async (row: unknown) => {
          rows.push(row)
          return true
        },
      } as never,
    })
    r.handleEvent(session as never, ev('user/message', { role: 'user', content: [] }))
    r.handleEvent(
      session as never,
      ev('assistant/message', {
        turn: 1,
        step: 1,
        message: { role: 'assistant', content: [] },
        stream: [],
      }),
    )
    expect(rows).toHaveLength(0)
  })
  it('tracks models per session', () => {
    const rows: unknown[] = []
    const r = new Recorder({
      isEnabled: () => true,
      ledger: {
        append: async (row: unknown) => {
          rows.push(row)
          return true
        },
      } as never,
    })
    r.handleEvent(
      { id: 'a' } as never,
      ev('request/header', {
        header: { config: { provider: 'deepseek', model: 'flash' } },
        reason: 'initial',
      }),
    )
    r.handleEvent(
      { id: 'b' } as never,
      ev('request/header', {
        header: { config: { provider: 'deepseek', model: 'pro' } },
        reason: 'initial',
      }),
    )
    r.handleEvent({ id: 'b' } as never, usageMsg)
    expect(rows[0]).toMatchObject({ session: 'b', model: 'pro' })
  })
  it('skips assistant/message rows with no known model (enabled mid-session)', () => {
    const rows: unknown[] = []
    const r = new Recorder({
      isEnabled: () => true,
      ledger: {
        append: async (row: unknown) => {
          rows.push(row)
          return true
        },
      } as never,
    })
    r.handleEvent(session as never, usageMsg)
    expect(rows).toHaveLength(0)
  })
  it('reports append failures via onAppendFailure (returned false)', async () => {
    const failures: unknown[] = []
    const r = new Recorder({
      isEnabled: () => true,
      ledger: { append: async () => false } as never,
      onAppendFailure: (error) => {
        failures.push(error)
      },
    })
    r.handleEvent(
      session as never,
      ev('request/header', {
        header: { config: { provider: 'deepseek', model: 'deepseek-v4-flash' } },
        reason: 'initial',
      }),
    )
    r.handleEvent(session as never, usageMsg)
    await vi.waitFor(() => expect(failures).toHaveLength(1))
  })
  it('reports append rejections via onAppendFailure', async () => {
    const failures: unknown[] = []
    const r = new Recorder({
      isEnabled: () => true,
      ledger: {
        append: async () => {
          throw new Error('disk full')
        },
      } as never,
      onAppendFailure: (error) => {
        failures.push(error)
      },
    })
    r.handleEvent(
      session as never,
      ev('request/header', {
        header: { config: { provider: 'deepseek', model: 'deepseek-v4-flash' } },
        reason: 'initial',
      }),
    )
    r.handleEvent(session as never, usageMsg)
    await vi.waitFor(() => expect(failures).toHaveLength(1))
    expect(failures[0]).toBeInstanceOf(Error)
    expect((failures[0] as Error).message).toBe('disk full')
  })
  it('defaults to console.warn on append failure', async () => {
    const spy = vi.spyOn(console, 'warn').mockImplementation(() => {})
    try {
      const r = new Recorder({
        isEnabled: () => true,
        ledger: { append: async () => false } as never,
      })
      r.handleEvent(
        session as never,
        ev('request/header', {
          header: { config: { provider: 'deepseek', model: 'deepseek-v4-flash' } },
          reason: 'initial',
        }),
      )
      r.handleEvent(session as never, usageMsg)
      await vi.waitFor(() => expect(spy).toHaveBeenCalled())
    } finally {
      spy.mockRestore()
    }
  })
})
