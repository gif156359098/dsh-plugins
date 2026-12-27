/** FastSH MCP 工具文本响应的解析（run / run_batch / session）。 */

export interface SpillInfo {
  /** 接管到 ResultStore 后的结果句柄 res_<hex>（由工具层填充）。 */
  handle?: string
  /** FastSH 进程内的 @N 句柄（进程重启后失效）。 */
  fastshHandle?: string
  /** FastSH 报告的溢写文件路径（接管后删除，不对外暴露）。 */
  file?: string
  bytes?: number
  lines?: number
  truncated: boolean
}

export interface ParsedRun {
  stdout: string
  stderr: string
  exitCode: number | null
  timedOut: boolean
  durationMs: number | null
  kind: string | null
  isError: boolean
  raw: string
  spill?: SpillInfo
  footer: string | null
}

export interface ParsedBatchJob extends ParsedRun {
  index: number
  id?: string
  cmd?: string
  skipped: boolean
  ok: boolean
}

export interface ParsedBatch {
  jobs: ParsedBatchJob[]
  durationMs: number | null
  summary: { total: number; failed: number; skipped: number } | null
  isError: boolean
  raw: string
  footer: string | null
}

export interface SessionInfo {
  id: string
  pid?: number
  state: string
  exitCode?: number
  bufferedBytes?: number
}

export interface ParsedSession {
  output: string
  durationMs: number | null
  footer: string | null
  sessionId?: string
  pid?: number
  state?: string
  exitCode?: number
  bufferedBytes?: number
  wroteBytes?: number
  waitTimedOut: boolean
  sessions: SessionInfo[]
  spill?: SpillInfo
  isError: boolean
  raw: string
}

const FOOTER_RE = /^\[(\d+)ms(?: · (.*))?\]$/
const BLOCK_RE = /^=== \[(\d+)(?: · ([^\]]+))?\] (.*) ===$/
const SESSION_LINE_RE = /^(\S+) · pid (\d+) · (running|exited (\d+)|killed) · buffered (\d+)B$/

interface Footer {
  durationMs: number
  parts: string[]
  raw: string
}

function splitFooter(lines: readonly string[]): { lines: string[]; footer: Footer | null } {
  let end = lines.length
  while (end > 0 && lines[end - 1].trim() === '') end -= 1
  if (end === 0) return { lines: [], footer: null }
  const last = lines[end - 1].trim()
  const match = FOOTER_RE.exec(last)
  if (!match) return { lines: lines.slice(0, end), footer: null }
  const parts = (match[2] ?? '')
    .split(' · ')
    .map((part) => part.trim())
    .filter((part) => part !== '')
  return {
    lines: lines.slice(0, end - 1),
    footer: { durationMs: Number(match[1]), parts, raw: last },
  }
}

function trimTrailingEmpty(lines: readonly string[]): string[] {
  let end = lines.length
  while (end > 0 && lines[end - 1].trim() === '') end -= 1
  return lines.slice(0, end)
}

function extractSpill(lines: readonly string[]): { lines: string[]; spill?: SpillInfo } {
  const out: string[] = []
  let spill: SpillInfo | undefined
  for (let index = 0; index < lines.length; index += 1) {
    const line = lines[index]
    const start = line.includes('[output capped:')
      ? line.indexOf('[output capped:')
      : line.includes('[spilled ')
        ? line.indexOf('[spilled ')
        : -1
    if (start < 0 || spill !== undefined) {
      out.push(line)
      continue
    }
    const end = line.lastIndexOf(']')
    const marker = end > start ? line.slice(start, end + 1) : line.slice(start)
    const bytes = /spilled (\d+)B/.exec(marker)
    const linesMatch = /(\d+) lines/.exec(marker)
    const handle = /→ @(\d+)/.exec(marker)
    const file = /file: ([^\]]+)/.exec(marker)
    spill = {
      truncated: true,
      ...(bytes ? { bytes: Number(bytes[1]) } : {}),
      ...(linesMatch ? { lines: Number(linesMatch[1]) } : {}),
      ...(handle ? { fastshHandle: `@${handle[1]}` } : {}),
      ...(file ? { file: file[1].trim() } : {}),
    }
    const before = line.slice(0, start).trim()
    const after = end >= 0 ? line.slice(end + 1).trim() : ''
    if (before !== '' && before !== '...') out.push(before)
    while (out.length > 0) {
      const last = out[out.length - 1].trim()
      if (last === '...' || /^\[capped: .*\]$/.test(last)) out.pop()
      else break
    }
    if (after !== '' && after !== '...') out.push(after)
    while (index + 1 < lines.length && lines[index + 1].trim() === '...') index += 1
  }
  return spill !== undefined ? { lines: out, spill } : { lines: out }
}

/** 解析 fastsh run 的文本输出。 */
export function parseRunText(raw: string, isError: boolean): ParsedRun {
  const lines = raw.replace(/\r\n/g, '\n').split('\n')
  const { lines: noFooter, footer } = splitFooter(lines)
  const { lines: body, spill } = extractSpill(noFooter)
  let splitAt = -1
  for (let index = 0; index < body.length; index += 1) {
    if (body[index] === '[stderr]') {
      splitAt = index
      break
    }
  }
  const stdoutLines = splitAt >= 0 ? body.slice(0, splitAt) : body
  const stderrLines = splitAt >= 0 ? body.slice(splitAt + 1) : []
  const parts = footer?.parts ?? []
  const exitPart = parts.find((part) => /^exit \d+$/.test(part))
  const timedOut = parts.some((part) => part === 'timed out')
  const kindParts = parts.filter((part) => !/^exit \d+$/.test(part) && part !== 'timed out')
  const kind = kindParts.length > 0 ? kindParts.join(' · ') : null
  let exitCode: number | null
  if (exitPart !== undefined) exitCode = Number(exitPart.slice(5))
  else if (timedOut) exitCode = null
  else if (footer === null) exitCode = isError ? null : 0
  else if (kind === 'error') exitCode = null
  else exitCode = 0
  return {
    stdout: trimTrailingEmpty(stdoutLines).join('\n'),
    stderr: trimTrailingEmpty(stderrLines).join('\n'),
    exitCode,
    timedOut,
    durationMs: footer?.durationMs ?? null,
    kind,
    isError,
    raw,
    ...(spill !== undefined ? { spill } : {}),
    footer: footer?.raw ?? null,
  }
}

/** 解析 fastsh run_batch 的文本输出。 */
export function parseBatchText(raw: string, isError: boolean): ParsedBatch {
  const normalized = raw.replace(/\r\n/g, '\n')
  const lines = normalized.split('\n')
  const { lines: noFooter, footer } = splitFooter(lines)
  const jobs: ParsedBatchJob[] = []
  let current: { index: number; id?: string; cmd: string; lines: string[] } | undefined
  const flush = (): void => {
    if (current === undefined) return
    const parsed = parseRunText(current.lines.join('\n'), false)
    const skipped = /^skipped: /m.test(parsed.stdout)
    const ok =
      !skipped &&
      !parsed.timedOut &&
      parsed.kind !== 'error' &&
      (parsed.exitCode === null ? parsed.kind !== null : parsed.exitCode === 0)
    jobs.push({
      ...parsed,
      index: current.index,
      ...(current.id !== undefined ? { id: current.id } : {}),
      cmd: current.cmd,
      skipped,
      ok,
    })
    current = undefined
  }
  for (const line of noFooter) {
    const match = BLOCK_RE.exec(line)
    if (match !== null) {
      flush()
      current = {
        index: Number(match[1]),
        ...(match[2] !== undefined ? { id: match[2] } : {}),
        cmd: match[3],
        lines: [],
      }
      continue
    }
    if (current !== undefined) current.lines.push(line)
  }
  flush()
  const parts = footer?.parts ?? []
  const totalMatch = parts.map((part) => /^(\d+) jobs?$/.exec(part)).find((m) => m !== null)
  const failedMatch = parts.map((part) => /^(\d+) failed$/.exec(part)).find((m) => m !== null)
  const skippedMatch = parts.map((part) => /^(\d+) skipped$/.exec(part)).find((m) => m !== null)
  const summary =
    footer !== null && totalMatch !== null && totalMatch !== undefined
      ? {
          total: Number(totalMatch[1]),
          failed: failedMatch != null ? Number(failedMatch[1]) : 0,
          skipped:
            skippedMatch != null
              ? Number(skippedMatch[1])
              : jobs.filter((job) => job.skipped).length,
        }
      : null
  return {
    jobs,
    durationMs: footer?.durationMs ?? null,
    summary,
    isError,
    raw,
    footer: footer?.raw ?? null,
  }
}

/** 解析 fastsh session 的文本输出。 */
export function parseSessionText(raw: string, isError: boolean): ParsedSession {
  const lines = raw.replace(/\r\n/g, '\n').split('\n')
  const { lines: noFooter, footer } = splitFooter(lines)
  const { lines: body, spill } = extractSpill(noFooter)
  const parts = footer?.parts ?? []
  const result: ParsedSession = {
    output: trimTrailingEmpty(body).join('\n'),
    durationMs: footer?.durationMs ?? null,
    footer: footer?.raw ?? null,
    waitTimedOut: parts.some((part) => part.startsWith('wait_for timed out')),
    sessions: [],
    isError,
    raw,
    ...(spill !== undefined ? { spill } : {}),
  }
  for (const part of parts) {
    const sessionMatch = /^session (\S+?)(?: (killed))?$/.exec(part)
    if (sessionMatch !== null) {
      result.sessionId = sessionMatch[1]
      if (sessionMatch[2] === 'killed') result.state = 'killed'
      continue
    }
    const pidMatch = /^pid (\d+)$/.exec(part)
    if (pidMatch !== null) {
      result.pid = Number(pidMatch[1])
      continue
    }
    const exitedMatch = /^exited (\d+)$/.exec(part)
    if (exitedMatch !== null) {
      result.state = 'exited'
      result.exitCode = Number(exitedMatch[1])
      continue
    }
    const wroteMatch = /^wrote (\d+) bytes$/.exec(part)
    if (wroteMatch !== null) {
      result.state = 'wrote'
      result.wroteBytes = Number(wroteMatch[1])
      continue
    }
    if (part === 'running') {
      result.state = 'running'
      continue
    }
    if (part === 'error') {
      result.state = 'error'
      continue
    }
    const countMatch = /^(\d+) sessions?$/.exec(part)
    if (countMatch !== null) result.state = 'list'
  }
  for (const line of body) {
    const match = SESSION_LINE_RE.exec(line.trim())
    if (match === null) continue
    result.sessions.push({
      id: match[1],
      pid: Number(match[2]),
      state: match[3].startsWith('exited') ? 'exited' : match[3],
      ...(match[4] !== undefined ? { exitCode: Number(match[4]) } : {}),
      bufferedBytes: Number(match[5]),
    })
  }
  if (result.state === undefined && result.sessionId !== undefined && !isError)
    result.state = 'running'
  return result
}
