import { describe, it, expect } from 'vitest'
import { createAiRenameHandler } from '../src/index.js'

function userEvent(seq: number, text: string) {
  return { type: 'user/message', seq, data: { content: [{ type: 'text', text }] } }
}
function contextEvent(seq: number) {
  return {
    type: 'request/context',
    seq,
    data: { provider: 'deepseek-official', model: 'deepseek-v4-flash' },
  }
}

class FakeRes {
  status = 0
  headers: Record<string, string> = {}
  body = ''
  writeHead(status: number, headers: Record<string, string>) {
    this.status = status
    this.headers = headers
  }
  end(payload: string) {
    this.body = payload
  }
}

// 单发假流：仅在订阅 data 时投递一次 body；其余事件订阅（error/aborted）不得清空
// 待发内容——真实 Node 流按订阅同步注册、事件异步推送，注册顺序无关。
function makeReq(body: object) {
  let sent = JSON.stringify(body)
  return {
    method: 'POST',
    url: '/dsh-session-tools/ai-rename',
    on(event: string, cb: (chunk: string) => void) {
      if (event === 'data' && sent !== '') {
        const payload = sent
        sent = ''
        cb(payload)
      }
      if (event === 'end') cb('')
    },
  }
}

function makeCtx(overrides: Record<string, unknown> = {}) {
  const base = {
    get(id: string) {
      if (id === 'sessionQuery') {
        return {
          readSession: async (sessionId: string) => ({
            session: { id: sessionId },
            inheritedEventCount: 0,
            events: overrides.events ?? [userEvent(1, 'hi'), contextEvent(2)],
          }),
        }
      }
      if (id === 'webServer') return { register: () => {} }
      return undefined
    },
    logger: { warn: () => {} },
    llm: {
      async *stream() {
        yield { type: 'text-delta', index: 0, text: '新标题' }
        yield { type: 'finish', reason: { kind: 'stop' } }
      },
    },
  }
  return { ...base, ...overrides } as never
}

describe('createAiRenameHandler', () => {
  it('POST 有效请求 → 200 返回标题', async () => {
    const handler = createAiRenameHandler(makeCtx() as never)
    const res = new FakeRes()
    await handler(makeReq({ sessionId: 'session-1' }) as never, res as never)
    expect(res.status).toBe(200)
    expect(JSON.parse(res.body)).toEqual({ title: '新标题' })
  })

  it('空会话 → 400 empty-session', async () => {
    const handler = createAiRenameHandler(makeCtx({ events: [] }) as never)
    const res = new FakeRes()
    await handler(makeReq({ sessionId: 'session-1' }) as never, res as never)
    expect(res.status).toBe(400)
    expect(JSON.parse(res.body).error).toBe('empty-session')
  })

  it('无模型路由 → 400 no-route', async () => {
    const handler = createAiRenameHandler(makeCtx({ events: [userEvent(1, 'hi')] }) as never)
    const res = new FakeRes()
    await handler(makeReq({ sessionId: 'session-1' }) as never, res as never)
    expect(res.status).toBe(400)
    expect(JSON.parse(res.body).error).toBe('no-route')
  })

  it('LLM 失败 → 502 llm-failed', async () => {
    const llm = {
      async *stream() {
        yield {
          type: 'finish',
          reason: { kind: 'error', failure: { message: 'network down', code: 'X' } },
        }
      },
    }
    const handler = createAiRenameHandler(makeCtx({ llm } as never) as never)
    const res = new FakeRes()
    await handler(makeReq({ sessionId: 'session-1' }) as never, res as never)
    expect(res.status).toBe(502)
    expect(JSON.parse(res.body).error).toBe('llm-failed')
  })

  it('无效 JSON body（如 {）→ 400 bad-request', async () => {
    const handler = createAiRenameHandler(makeCtx() as never)
    const res = new FakeRes()
    const req = {
      method: 'POST',
      url: '/dsh-session-tools/ai-rename',
      on(event: string, cb: (...args: unknown[]) => void) {
        if (event === 'data') cb('{')
        if (event === 'end') cb()
      },
    }
    await handler(req as never, res as never)
    expect(res.status).toBe(400)
    expect(JSON.parse(res.body).error).toBe('bad-request')
  })

  it('请求流 error 事件 → 400 bad-request', async () => {
    const handler = createAiRenameHandler(makeCtx() as never)
    const res = new FakeRes()
    const req = {
      method: 'POST',
      url: '/dsh-session-tools/ai-rename',
      on(event: string, cb: (...args: unknown[]) => void) {
        if (event === 'error') cb(new Error('ECONNRESET'))
        if (event === 'end') cb()
      },
    }
    await handler(req as never, res as never)
    expect(res.status).toBe(400)
    expect(JSON.parse(res.body).error).toBe('bad-request')
  })

  it('LLM 未知异常 → 500 unknown（TGE unknown 不再落 502）', async () => {
    const llm = {
      stream() {
        throw new Error('boom')
      },
    }
    const handler = createAiRenameHandler(makeCtx({ llm } as never) as never)
    const res = new FakeRes()
    await handler(makeReq({ sessionId: 'session-1' }) as never, res as never)
    expect(res.status).toBe(500)
    expect(JSON.parse(res.body).error).toBe('unknown')
  })
})
