import { createUserMessage } from '@deepseek-ai/dsh-llm'
import { normalizeSessionTitle } from '@deepseek-ai/dsh-session-title'

// 0.1.7-alpha.1：官方 MessageSourceMap 改成「合并可扩展的 sum type，且没有通用的
// plugin 兜底 kind」——每个生产者在自己模块里声明自己的 kind（官方 dsh-tools 的
// 'tool-registry'、dsh-agent 的 'model-selection' 都是这个写法）。旧版的
// `{ kind: 'plugin', plugin: 'dsh-session-tools' }` 已不存在。
declare module '@deepseek-ai/dsh-llm' {
  interface MessageSourceMap {
    /** 本插件为会话标题生成而合成的一条 user 消息。 */
    'session-tools': {
      kind: 'session-tools'
    }
  }
}

/** 一条可作标题输入的会话用户消息。 */
export interface TitleUserMessage {
  readonly seq: number
  readonly text: string
}

/** 最小会话事件视图（duck-typed，便于测试与隔离 dsh-session 类型）。 */
export interface SessionEventLike {
  readonly type: string
  readonly seq: number
  readonly data: unknown
}

export type TitleGenerationErrorCode =
  'empty-session' | 'no-route' | 'llm-failed' | 'timeout' | 'unknown'

export class TitleGenerationError extends Error {
  readonly code: TitleGenerationErrorCode
  constructor(code: TitleGenerationErrorCode, message: string) {
    super(message)
    this.code = code
  }
}

/** 提取全部 user/message 事件的可读文本（text 块拼接；无文本块跳过）。 */
export function extractUserMessages(events: readonly SessionEventLike[]): TitleUserMessage[] {
  const out: TitleUserMessage[] = []
  for (const ev of events) {
    if (ev.type !== 'user/message') continue
    const data = ev.data as { content?: readonly { type?: string; text?: string }[] }
    const text = (data.content ?? [])
      .filter((c) => c.type === 'text' && typeof c.text === 'string')
      .map((c) => c.text as string)
      .join('')
    if (text.length > 0) out.push({ seq: ev.seq, text })
  }
  return out
}

/** 折叠最后一条 request/context 事件的模型路由。 */
export function foldRoute(
  events: readonly SessionEventLike[],
): { provider: string; model: string } | undefined {
  let route: { provider: string; model: string } | undefined
  for (const ev of events) {
    if (ev.type !== 'request/context') continue
    const data = ev.data as { provider?: string; model?: string }
    if (typeof data.provider === 'string' && typeof data.model === 'string') {
      route = { provider: data.provider, model: data.model }
    }
  }
  return route
}

/**
 * 标题输入预算截断：从最新往旧累计直到估算字节接近 maxInputBytes，
 * 返回时间顺序（旧→新）子集；始终保留最新消息。
 */
export function truncateMessages(
  messages: readonly TitleUserMessage[],
  maxInputBytes: number,
): TitleUserMessage[] {
  if (messages.length === 0) return []
  const budget = Math.max(256, Math.floor(maxInputBytes * 0.8))
  const picked: TitleUserMessage[] = []
  let used = 0
  for (let i = messages.length - 1; i >= 0; i--) {
    const est = Math.ceil(encodeURIComponent(messages[i].text).length * 1.1) + 24
    if (picked.length > 0 && used + est > budget) break
    picked.push(messages[i])
    used += est
  }
  return picked.reverse()
}

/** 官方 JSON framing 用户消息包（防用户文本破坏结构定界）。 */
export function buildTitlePrompt(messages: readonly TitleUserMessage[]): string {
  const framed = JSON.stringify(messages.map(({ seq, text }) => ({ seq, text })))
  return 'Generate the session title from this JSON array of human messages:\n' + framed
}

/** 官方同款 system 指令（与 dsh-session-title-llm 一致，参数可配）。 */
export function titleSystemPrompt(targetWords: number, targetCjkCharacters: number): string {
  return [
    'Create a concise title for an AI coding-assistant session from the supplied human messages.',
    'Return only the title on one line, **in plain text of natural language**, with no quotes, prefix, explanation, Markdown, XML, or terminal control codes. No code is allowed.',
    'Use the language of the messages.',
    'Aim for about ' +
      targetWords +
      ' words in non-CJK languages or ' +
      targetCjkCharacters +
      ' CJK characters.',
  ].join('\n')
}

/** llm.stream 最小接口（duck-typed，测试可注入 fake 流）。 */
export interface LlmStreamLike {
  stream(options: {
    provider: string
    model: string
    messages: unknown[]
    system?: string
    maxTokens?: number
    sessionId?: unknown
    purpose?: 'session-title'
    signal?: AbortSignal
  }): AsyncIterable<{
    type: string
    text?: string
    reason?: { kind?: string; failure?: { message?: string } }
  }>
}

export interface GenerateTitleInput {
  readonly events: readonly SessionEventLike[]
  readonly route: { provider: string; model: string } | undefined
  readonly llm: LlmStreamLike
  readonly sessionId: string
  readonly signal?: AbortSignal
  readonly targetWords?: number
  readonly targetCjkCharacters?: number
  readonly maxInputBytes?: number
  readonly maxOutputTokens?: number
  readonly timeoutMs?: number
}

/** 会话内生成标题：提取消息 → 校验 → 截断 → LLM 流式调用（官方同款 prompt）→ normalize。 */
export async function generateTitleInSession(input: GenerateTitleInput): Promise<string> {
  const {
    events,
    route,
    llm,
    sessionId,
    signal,
    targetWords = 5,
    targetCjkCharacters = 10,
    maxInputBytes = 4096,
    maxOutputTokens = 64,
    timeoutMs = 60000,
  } = input

  const messages = extractUserMessages(events)
  if (messages.length === 0) {
    throw new TitleGenerationError('empty-session', '会话没有可用的人类消息，无法生成标题')
  }
  if (route === undefined) {
    throw new TitleGenerationError('no-route', '会话没有记录模型路由，无法生成标题')
  }

  const selected = truncateMessages(messages, maxInputBytes)
  const userPrompt = buildTitlePrompt(selected)
  const system = titleSystemPrompt(targetWords, targetCjkCharacters)

  // 组合超时与外部取消：手动桥接 deadline 信号。超时以携带
  // TitleGenerationError('timeout') 为 reason 的方式 abort，供 catch 识别 'timeout' code。
  const controller = new AbortController()
  const deadline = setTimeout(
    () => controller.abort(new TitleGenerationError('timeout', '标题生成超时')),
    timeoutMs,
  )
  const onAbort = () => controller.abort()
  signal?.addEventListener('abort', onAbort, { once: true })

  // 中止门闩：controller.signal 一触发 abort 即拒绝（底层 llm 流未必响应 abort，
  // 超时/取消语义必须由本函数自身兜底）。超时 reason 为 TitleGenerationError；
  // 外部取消不带 reason（AbortError）→ 抛 'unknown'。
  const abortGate = new Promise<never>((_, reject) => {
    const rejectAbort = () => {
      const reason = controller.signal.reason
      reject(
        reason instanceof TitleGenerationError
          ? reason
          : new TitleGenerationError('unknown', '请求已取消'),
      )
    }
    if (controller.signal.aborted) rejectAbort()
    else controller.signal.addEventListener('abort', rejectAbort, { once: true })
  })

  try {
    const userMessage = createUserMessage({
      content: [{ type: 'text', text: userPrompt }],
      source: { kind: 'session-tools' },
    })
    const stream = llm.stream({
      provider: route.provider,
      model: route.model,
      messages: [userMessage],
      system,
      maxTokens: maxOutputTokens,
      sessionId,
      purpose: 'session-title',
      signal: controller.signal,
    })

    let text = ''
    // 消费流：finish chunk 的 reason 为官方对象形态（FinishReason），逐 kind 判定。
    const consume = (async () => {
      for await (const chunk of stream) {
        if (chunk.type === 'text-delta' && typeof chunk.text === 'string') text += chunk.text
        if (chunk.type !== 'finish') continue
        const kind = chunk.reason?.kind
        if (kind === 'stop') return
        if (kind === 'max-tokens') {
          throw new TitleGenerationError('llm-failed', '标题输出超过 maxOutputTokens 限制')
        }
        if (kind === 'tool-calls') {
          throw new TitleGenerationError('llm-failed', '模型请求了工具，无法生成标题')
        }
        if (kind === 'error' || kind === 'aborted') {
          throw new TitleGenerationError(
            'llm-failed',
            '标题生成失败：' + (chunk.reason?.failure?.message ?? kind),
          )
        }
        throw new TitleGenerationError('llm-failed', '标题生成失败：未知完成原因 ' + String(kind))
      }
      throw new TitleGenerationError('llm-failed', '标题生成未收到完成事件')
    })()

    await Promise.race([consume, abortGate])

    const title = normalizeSessionTitle(text, Number.MAX_SAFE_INTEGER).trim()
    if (title.length === 0) {
      throw new TitleGenerationError('llm-failed', '模型未生成标题文本')
    }
    return title
  } catch (error) {
    // 超时（或任何携带 TitleGenerationError reason 的中止）优先原样上抛，保住 'timeout' code。
    if (controller.signal.aborted && controller.signal.reason instanceof TitleGenerationError) {
      throw controller.signal.reason
    }
    if (error instanceof TitleGenerationError) throw error
    // 外部取消（abort 无 reason）与其余未知错误 → 'unknown' 分支保留。
    if (signal?.aborted) throw new TitleGenerationError('unknown', '请求已取消')
    throw new TitleGenerationError(
      'unknown',
      error instanceof Error ? error.message : String(error),
    )
  } finally {
    clearTimeout(deadline)
    signal?.removeEventListener('abort', onAbort)
  }
}
