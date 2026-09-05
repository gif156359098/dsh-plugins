import { describe, it, expect } from 'vitest'
import {
  extractUserMessages,
  foldRoute,
  truncateMessages,
  buildTitlePrompt,
  generateTitleInSession,
  TitleGenerationError,
} from '../src/title.js'

function userEvent(seq: number, text: string) {
  return { type: 'user/message', seq, data: { content: [{ type: 'text', text }] } }
}
function contextEvent(seq: number, provider: string, model: string) {
  return { type: 'request/context', seq, data: { provider, model } }
}
function textDelta(index: number, text: string) {
  return { type: 'text-delta', index, text }
}
function finish(kind: string, failure?: { message?: string; code?: string }) {
  return failure === undefined
    ? { type: 'finish', reason: { kind } }
    : { type: 'finish', reason: { kind, failure } }
}

describe('extractUserMessages', () => {
  it('拼接 user/message 的 text 块并保留 seq', () => {
    const evs = [
      { type: 'turn/start', seq: 0, data: { turn: 1 } },
      userEvent(1, 'hello'),
      { type: 'assistant/message', seq: 2, data: { turn: 1, step: 1, message: {} } },
      userEvent(3, 'world'),
    ]
    const msgs = extractUserMessages(evs)
    expect(msgs).toEqual([
      { seq: 1, text: 'hello' },
      { seq: 3, text: 'world' },
    ])
  })

  it('跳过无文本块的 user/message（图片等）', () => {
    const evs = [
      { type: 'user/message', seq: 1, data: { content: [{ type: 'image', image: {} }] } },
    ]
    expect(extractUserMessages(evs)).toEqual([])
  })
})

describe('foldRoute', () => {
  it('取最后一条 request/context', () => {
    const evs = [
      contextEvent(1, 'deepseek-official', 'deepseek-v4-flash'),
      contextEvent(5, 'deepseek-official', 'deepseek-v4-pro'),
    ]
    expect(foldRoute(evs)).toEqual({ provider: 'deepseek-official', model: 'deepseek-v4-pro' })
  })
  it('无 request/context 返回 undefined', () => {
    expect(foldRoute([userEvent(1, 'hi')])).toBeUndefined()
  })
})

describe('truncateMessages', () => {
  it('不超过预算时保持全部并按时间序', () => {
    const msgs = [
      { seq: 1, text: 'a'.repeat(100) },
      { seq: 20, text: 'b'.repeat(100) },
    ]
    expect(truncateMessages(msgs, 4096).map((m) => m.seq)).toEqual([1, 20])
  })
  it('超预算时保留最新的几条（返回时间序）', () => {
    const msgs: { seq: number; text: string }[] = []
    for (let i = 1; i <= 10; i++) msgs.push({ seq: i, text: 'x'.repeat(300) })
    const out = truncateMessages(msgs, 1000)
    expect(out.length).toBeGreaterThan(0)
    expect(out[0].seq).toBeLessThan(out[out.length - 1].seq)
    expect(out[out.length - 1].seq).toBe(10)
  })
})

describe('buildTitlePrompt', () => {
  it('官方 JSON framing 文案', () => {
    const p = buildTitlePrompt([{ seq: 1, text: 'hi' }])
    expect(p).toBe(
      'Generate the session title from this JSON array of human messages:\n' +
        JSON.stringify([{ seq: 1, text: 'hi' }]),
    )
  })
})

describe('generateTitleInSession', () => {
  const baseEvents = [userEvent(1, '帮我写一个 React 组件'), userEvent(2, '再加一个测试')]

  function makeLlm(chunks: unknown[]) {
    return async function* stream() {
      yield* chunks as never[]
    }
  }
  function makeDeps(overrides: Record<string, unknown> = {}) {
    return {
      events: baseEvents,
      route: { provider: 'deepseek-official', model: 'deepseek-v4-flash' },
      llm: { stream: makeLlm([textDelta(0, 'React 组件实现'), finish('stop')]) } as never,
      sessionId: 'session-1',
      signal: new AbortController().signal,
      ...overrides,
    }
  }

  it('生成标题并输出单行纯文本', async () => {
    const title = await generateTitleInSession(makeDeps() as never)
    expect(title).toBe('React 组件实现')
  })

  it('空会话抛 empty-session', async () => {
    await expect(generateTitleInSession(makeDeps({ events: [] }) as never)).rejects.toMatchObject({
      code: 'empty-session',
    })
  })

  it('无路由抛 no-route', async () => {
    await expect(
      generateTitleInSession(makeDeps({ route: undefined }) as never),
    ).rejects.toMatchObject({
      code: 'no-route',
    })
  })

  it('LLM max-tokens 抛 llm-failed', async () => {
    await expect(
      generateTitleInSession(
        makeDeps({
          llm: { stream: makeLlm([textDelta(0, 'a'), finish('max-tokens')]) } as never,
        }) as never,
      ),
    ).rejects.toMatchObject({ code: 'llm-failed' })
  })

  it('LLM 错误 chunk 带原因', async () => {
    const err = await generateTitleInSession(
      makeDeps({
        llm: {
          stream: makeLlm([finish('error', { message: 'boom', code: 'X' })]),
        } as never,
      }) as never,
    ).catch((e: TitleGenerationError) => e)
    expect(err).toBeInstanceOf(TitleGenerationError)
    if (err instanceof TitleGenerationError) expect(err.message).toContain('boom')
  })

  it('LLM tool-calls 抛 llm-failed', async () => {
    await expect(
      generateTitleInSession(
        makeDeps({ llm: { stream: makeLlm([finish('tool-calls')]) } as never }) as never,
      ),
    ).rejects.toMatchObject({ code: 'llm-failed' })
  })

  it('LLM 卡死超过 timeoutMs 抛 timeout（code: timeout）', async () => {
    async function* hangingStream() {
      // 不响应 signal 且 3s 后才产出的假流：远晚于 timeoutMs=50ms 超时窗口，
      // 仅能由 generateTitleInSession 的超时门闩终止。
      await new Promise((resolve) => setTimeout(resolve, 3000))
      yield { type: 'finish', reason: { kind: 'stop' } }
    }
    await expect(
      generateTitleInSession(
        makeDeps({ llm: { stream: hangingStream } as never, timeoutMs: 50 }) as never,
      ),
    ).rejects.toMatchObject({ code: 'timeout' })
  })
})
