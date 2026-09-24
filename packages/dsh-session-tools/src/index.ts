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

/**
 * 读取请求体（上限 64KB）。请求流异常（ECONNRESET 等）/客户端提前中止都必须显式
 * 监听并 reject 收尾：无 'error' 监听时 Node 会以未捕获异常击穿宿主进程；不监听
 * 'aborted' 则 Promise 永不落定、handler 悬挂。与 dsh-memsearch 的 readJsonBody
 * 对齐（memsearch 按空 body 收尾落 400，此处 reject 交由调用方映射 400 bad-request）。
 */
function readBody(req: ReqLike): Promise<string> {
  return new Promise((resolve, reject) => {
    let size = 0
    let buf = ''
    req.on('error', () => reject(new Error('request stream error')))
    req.on('aborted', () => reject(new Error('request aborted by client')))
    req.on('data', (chunk: string) => {
      size += Buffer.byteLength(chunk, 'utf8')
      if (size > MAX_BODY_BYTES) {
        reject(new Error('request body too large'))
        return
      }
      buf += chunk
    })
    req.on('end', () => resolve(buf))
  })
}

function send(res: ResLike, status: number, payload: unknown): void {
  res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8' })
  res.end(JSON.stringify(payload))
}

/**
 * readSession 失败分类：仅「会话不存在」类错误映射 404，其余一律视为内部读错误（500）。
 * 会话不存在的真实形态：dsh-session-query 抛 SessionQueryError（code
 * SESSION_QUERY_SESSION_NOT_FOUND、消息 `session "…" not found`），持久化底层
 * 缺日志文件时为 ENOENT（消息与 errno code 均含 ENOENT）。宿主服务版本不定（duck-typing），
 * 按消息/errno 特征保守判断——命中任一特征即视为会话不存在，无特征就是内部错误。
 */
function isSessionNotFoundError(error: unknown): boolean {
  if (error instanceof Error) {
    if (/not found|not exist|不存在|ENOENT/i.test(error.message)) return true
    const code = (error as { code?: unknown }).code
    if (typeof code === 'string' && code === 'ENOENT') return true
  }
  return false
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
  stream(options: unknown): AsyncIterable<{
    type: string
    text?: string
    // 与 title.ts LlmStreamLike 对齐：finish chunk 的 reason 是官方对象形态
    // { kind, failure? }，不是字符串。
    reason?: { kind?: string; failure?: { message?: string } }
  }>
}

/** 构造 /dsh-session-tools/ai-rename 的 handler（独立导出便于测试）。 */
export function createAiRenameHandler(ctx: Context) {
  return async (req: ReqLike, res: ResLike): Promise<void> => {
    // ── 路由方法守卫：非 POST 一律 405，不落入业务逻辑（GET/HEAD 探测等）──
    if (req.method !== 'POST') {
      send(res, 405, { error: 'method-not-allowed' })
      return
    }
    // ── 客户端请求面：body 读取/解析/形状错误一律 400 bad-request 并提前返回，
    // 不落入下方外层 catch（外层 500 只保留给真正的服务端异常）──
    let raw: string
    try {
      raw = await readBody(req)
    } catch (error) {
      send(res, 400, {
        error: 'bad-request',
        message: error instanceof Error ? error.message : String(error),
      })
      return
    }
    let parsed: unknown
    try {
      parsed = JSON.parse(raw)
    } catch {
      send(res, 400, { error: 'bad-request', message: 'request body is not valid JSON' })
      return
    }
    if (parsed === null || typeof parsed !== 'object' || Array.isArray(parsed)) {
      send(res, 400, { error: 'bad-request', message: 'request body must be a JSON object' })
      return
    }
    const body = parsed as { sessionId?: unknown }
    if (typeof body.sessionId !== 'string' || body.sessionId === '') {
      send(res, 400, { error: 'bad-request', message: 'sessionId is required' })
      return
    }
    try {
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
        if (isSessionNotFoundError(error)) {
          send(res, 404, {
            error: 'not-found',
            message: '读取会话失败：' + (error instanceof Error ? error.message : String(error)),
          })
        } else {
          // 内部读错误（持久化/校验/IO 等，无「会话不存在」特征）→ 500，与外层语义一致
          ctx.logger?.warn?.('[dsh-session-tools] readSession failed: ' + String(error))
          send(res, 500, {
            error: 'internal-read',
            message: error instanceof Error ? error.message : String(error),
          })
        }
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
        // 契约映射：empty-session/no-route → 400、timeout → 504、llm-failed → 502、
        // unknown → 500（unknown 是 TGE 包装的服务端异常，502 仅 llm-failed）。
        let status: number
        switch (error.code) {
          case 'empty-session':
          case 'no-route':
            status = 400
            break
          case 'llm-failed':
            status = 502
            break
          case 'timeout':
            status = 504
            break
          case 'unknown':
            status = 500
            break
          default:
            status = 500
            break
        }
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

export function apply(ctx: Context): () => void {
  // webServer 服务就绪后注册（1s unref 重试，memsearch 同款模式）。
  let attempted = false
  const tryRegister = (): void => {
    if (attempted) return
    const webServer = typeof ctx.get === 'function' ? (ctx.get('webServer') as unknown) : undefined
    if (webServer === undefined) return
    attempted = true
    try {
      const target = webServer as {
        register(route: {
          kind: 'exact'
          path: string
          handler: (req: ReqLike, res: ResLike) => void
        }): () => void
      }
      // 注册必须挂到 fiber 的 effect scope：webServer.register 返回注销函数，不接住它
      // 时 fiber 卸载（profile 产物一换就热重载）不撤销旧路由，新 fiber 注册同一路径即
      // `webserver: duplicate exact route "…"` ⇒ 该 entry 激活失败（2026-09-24 真机事故）。
      // 官方同构写法见 dsh-host-open-in-app：ctx.effect(() => ctx.webServer.register({…}))。
      ctx.effect(
        () =>
          target.register({
            kind: 'exact',
            path: '/dsh-session-tools/ai-rename',
            handler: createAiRenameHandler(ctx),
          }),
        'dsh-session-tools: /dsh-session-tools/ai-rename',
      )
    } catch (error) {
      ctx.logger?.warn?.('[dsh-session-tools] route registration failed: ' + String(error))
    }
  }
  tryRegister()
  const timer = setInterval(tryRegister, 1000)
  timer.unref?.()
  // timer 清理：cordis 4.x 没有 'dispose' 事件可订阅（lib/types/events.d.ts 的
  // Events 接口无此事件，宿主也无处 emit——dsh-desktop（已归档）src/index.ts:208-226 探索
  // 注释同款结论），插件卸载钩子是 apply 返回值：被收集为 fiber disposer，在插件
  // fiber 卸载（宿主停用/热重载）时执行。返回 clearInterval 防止长期运行的宿主
  // 重载插件后残留空转 timer（attempted=true 后 1s no-op）。
  return () => clearInterval(timer)
}
