import { Context } from '@deepseek-ai/cordis'
import { SessionId } from '@deepseek-ai/dsh-session'
import {
  foldRoute,
  generateTitleInSession,
  type SessionEventLike,
  TitleGenerationError,
} from './title.js'

export const name = 'dsh-session-tools'

export const inject = ['sessionQuery', 'llm']

/** webServer.register 的 handler 最小接口（memsearch 同款 duck-typing）。 */
export interface ReqLike {
  method?: string
  url?: string
  on(event: string, cb: (chunk: string) => void): unknown
}
export interface ResLike {
  writeHead(status: number, headers: Record<string, string>): unknown
  end(payload: string): unknown
}

const MAX_BODY_BYTES = 64 * 1024

function readBody(req: ReqLike): Promise<string> {
  return new Promise((resolve, reject) => {
    let size = 0
    let buf = ''
    req.on('data', (chunk: string) => {
      size += Buffer.byteLength(chunk, 'utf8')
      if (size > MAX_BODY_BYTES) {
        reject(new Error('request body too large'))
        return
      }
      buf += chunk
    })
    req.on('end', () => resolve(buf))
    // req.on('error') 由调用方兜底
  })
}

function send(res: ResLike, status: number, payload: unknown): void {
  res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8' })
  res.end(JSON.stringify(payload))
}

interface SessionQueryLike {
  readSession(
    sessionId: string,
    signal?: AbortSignal,
  ): Promise<{
    session: { id: string }
    inheritedEventCount: number
    events: readonly SessionEventLike[]
  }>
}
interface LlmLike {
  stream(
    options: unknown,
  ): AsyncIterable<{ type: string; text?: string; reason?: string; failure?: { message?: string } }>
}

/** 构造 /dsh-session-tools/ai-rename 的 handler（独立导出便于测试）。 */
export function createAiRenameHandler(ctx: Context) {
  return async (req: ReqLike, res: ResLike): Promise<void> => {
    try {
      const body = JSON.parse(await readBody(req)) as { sessionId?: unknown }
      if (typeof body.sessionId !== 'string' || body.sessionId === '') {
        send(res, 400, { error: 'bad-request', message: 'sessionId is required' })
        return
      }
      const ctxAny = ctx as unknown as { get(id: string): unknown; llm?: LlmLike }
      const sessionQuery = ctxAny.get('sessionQuery') as SessionQueryLike | undefined
      const llm = ctxAny.llm
      if (sessionQuery === undefined || llm === undefined) {
        send(res, 503, {
          error: 'unavailable',
          message: 'session query or llm service is unavailable',
        })
        return
      }
      const sessionId = SessionId(body.sessionId)
      let events: readonly SessionEventLike[]
      try {
        const snapshot = await sessionQuery.readSession(sessionId)
        events = snapshot.events
      } catch (error) {
        send(res, 404, {
          error: 'not-found',
          message: '读取会话失败：' + (error instanceof Error ? error.message : String(error)),
        })
        return
      }
      const title = await generateTitleInSession({
        events,
        route: foldRoute(events),
        llm: llm as never,
        sessionId,
        signal: undefined,
      })
      send(res, 200, { title })
    } catch (error) {
      if (error instanceof TitleGenerationError) {
        const status =
          error.code === 'empty-session' || error.code === 'no-route'
            ? 400
            : error.code === 'timeout'
              ? 504
              : 502
        send(res, status, { error: error.code, message: error.message })
        return
      }
      ctx.logger?.warn?.('[dsh-session-tools] ai-rename failed: ' + String(error))
      send(res, 500, {
        error: 'unknown',
        message: error instanceof Error ? error.message : String(error),
      })
    }
  }
}

export function apply(ctx: Context): void {
  // webServer 服务就绪后注册（1s unref 重试，memsearch 同款模式）。
  let attempted = false
  const tryRegister = (): void => {
    if (attempted) return
    const webServer = typeof ctx.get === 'function' ? (ctx.get('webServer') as unknown) : undefined
    if (webServer === undefined) return
    attempted = true
    try {
      ;(
        webServer as {
          register(route: {
            kind: 'exact'
            path: string
            handler: (req: ReqLike, res: ResLike) => void
          }): unknown
        }
      ).register({
        kind: 'exact',
        path: '/dsh-session-tools/ai-rename',
        handler: createAiRenameHandler(ctx),
      })
    } catch (error) {
      ctx.logger?.warn?.('[dsh-session-tools] route registration failed: ' + String(error))
    }
  }
  tryRegister()
  const timer = setInterval(tryRegister, 1000)
  timer.unref?.()
}
