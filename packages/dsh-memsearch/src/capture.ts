import {
  appendFileSync,
  existsSync,
  mkdirSync,
  readFileSync,
  readdirSync,
  writeFileSync,
} from 'node:fs'
import { join } from 'node:path'
import { CAPTURE_MAX_CHARS, DAILY_FILE_RE } from './model.js'

/** session 事件流的结构化最小接口（来自 dsh-session，duck-typing）。 */
export interface SessionEventLike {
  type: string
  data?: Record<string, unknown>
}

/**
 * Session 的最小结构化接口（来自 dsh-session，duck-typing）。
 * 0.1.2-alpha.4 起 `Session.events` 已被按需读取 API 取代：全量读取走
 * `snapshotEvents()`（返回不可变数组，与新 `events` 语义等价）。
 */
export interface SessionLike {
  id: string
  header?: { cwd?: string }
  snapshotEvents(): readonly SessionEventLike[]
}

/** `[User]`/`[Assistant]` 文本：取 content 里全部 text 块拼接。 */
function textFromContent(content: unknown): string {
  return (Array.isArray(content) ? content : [])
    .filter(
      (block) =>
        block &&
        typeof block === 'object' &&
        block.type === 'text' &&
        typeof block.text === 'string',
    )
    .map((block) => (block as { text: string }).text)
    .join('\n')
    .trim()
}

/** 本地 YYYY-MM-DD。 */
export function todayStr(): string {
  return new Date().toISOString().slice(0, 10)
}

/** 本地 HH:MM。 */
export function hhmmStr(): string {
  const now = new Date()
  const pad = (n: number): string => String(n).padStart(2, '0')
  return `${pad(now.getHours())}:${pad(now.getMinutes())}`
}

/** 读取会话当前全部事件（alpha.4 起的按需快照读取，旧 events 已移除）。 */
function sessionEvents(session: SessionLike): readonly SessionEventLike[] {
  return session.snapshotEvents()
}

/**
 * 渲染一轮 turn 为共享 transcript 格式（`[User]`/`[Assistant]`/`[Tool call]`）。
 * 无真实用户消息返回 null。
 */
export function renderTurn(
  session: SessionLike,
  turnEndEvent: { data: { turn: number } },
): string | null {
  const turn = turnEndEvent.data.turn
  const events = sessionEvents(session)
  const startIndex = events.findIndex(
    (event) => event.type === 'turn/start' && event.data?.turn === turn,
  )
  if (startIndex < 0) return null
  const endIndex = events.findIndex(
    (event) => event.type === 'turn/end' && event.data?.turn === turn,
  )
  const turnEvents = endIndex > startIndex ? events.slice(startIndex + 1, endIndex) : []

  const lines: string[] = [`=== Turn ${turn} ===`]
  let hasUser = false
  for (const event of turnEvents) {
    if (event.type === 'user/message') {
      const src = event.data?.source
      if (!src || typeof src !== 'object' || (src as { kind?: string }).kind !== 'user') continue
      const text = textFromContent(event.data?.content)
      if (!text) continue
      lines.push('', `[User]: ${text}`)
      hasUser = true
    } else if (event.type === 'assistant/message') {
      const text = textFromContent(
        (event.data?.message as { content?: unknown } | undefined)?.content,
      )
      if (!text) continue
      lines.push('', `[Assistant]: ${text}`)
    } else if (event.type === 'tool/call') {
      lines.push('', `[Tool call]: ${event.data?.name ?? ''}`)
    }
  }
  if (!hasUser) return null
  const render = lines.join('\n').slice(0, CAPTURE_MAX_CHARS).trim()
  if (render.length <= 10) return null
  return render
}

/** 任一当日文件里已存在该 session/turn 锚点。 */
export function captureExists(memoryDir: string, sessionId: string, turn: number): boolean {
  let files: string[]
  try {
    files = readdirSync(memoryDir)
  } catch {
    return false
  }
  const anchor = `<!-- session:${sessionId} turn:${turn} `
  for (const file of files) {
    if (!DAILY_FILE_RE.test(file)) continue
    try {
      if (readFileSync(join(memoryDir, file), 'utf-8').includes(anchor)) return true
    } catch {
      /* 不可读文件跳过 */
    }
  }
  return false
}

/** 追加一条捕获到当日记忆文件（共享四平台 anchor 格式）。 */
export function writeCapture(
  memoryDir: string,
  body: string,
  sessionId: string,
  turn: number,
  dbPath: string,
): void {
  mkdirSync(memoryDir, { recursive: true })
  const today = todayStr()
  const hhmm = hhmmStr()
  const file = join(memoryDir, `${today}.md`)
  if (!existsSync(file)) {
    writeFileSync(file, `# ${today}\n\n## Session ${hhmm}\n\n`, 'utf-8')
  }
  const anchor = `<!-- session:${sessionId} turn:${turn} db:${dbPath} -->\n`
  const entry = `### ${hhmm}\n${anchor}${body}\n\n`
  appendFileSync(file, entry, 'utf-8')
}

/**
 * 经 sessionPersistence.locate 解析 session 日志路径（duck-typing）。
 *
 * 版本兼容（本插件未声明 dsh-session-persistence 依赖，访问全部走 duck-typing）：
 * - v0.1.2（0.1.2-rc.1）：locate 是 SessionPersistence 抽象类的公开 API；
 * - v0.1.3（0.1.3-alpha.2）：SessionPersistence 改为 SessionHandle 契约，抽象类
 *   不再声明 locate（公开面只剩 create/open/flush/stat/list）；JSONL 后端仍保留
 *   同名 private 方法（仅诊断用途，未列入公开契约）——duck-typing 在运行时
 *   仍可调用并返回路径，但该途径不再受官方契约保障（不同后端可能不提供）。
 * 失败或不可得时返回空串（调用方 anchor 的 db 字段留空，不影响记忆捕获/注入）。
 */
export function sessionLogPath(sessionPersistence: unknown, session: SessionLike): string {
  try {
    const locate = (
      sessionPersistence as
        { locate?: (h?: SessionLike['header']) => { path?: string } | undefined } | undefined
    )?.locate
    const location = locate?.(session?.header)
    if (location && typeof location.path === 'string' && location.path) return location.path
  } catch {
    /* 留空 */
  }
  return ''
}

/** 记忆目录的 memory 子目录。 */
export function memoryDirForProject(memsearchDir: string): string {
  return join(memsearchDir, 'memory')
}
