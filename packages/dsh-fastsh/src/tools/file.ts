import { createHash, randomBytes } from 'node:crypto'
import {
  existsSync,
  lstatSync,
  mkdirSync,
  readFileSync,
  renameSync,
  statSync,
  unlinkSync,
  writeFileSync,
} from 'node:fs'
import path from 'node:path'
import { defineTool, type ToolDefinition } from '@deepseek-ai/dsh-tools'
import { guardPath, type PathPolicy } from '../path-guard.js'
import type { ExecInfo, FastshRuntime } from '../runtime.js'
import { ToolError, type Outcome } from '../types.js'
import { nullable, objectSchema, outcomeSchema } from '../outcome-schema.js'
import { renderOutcome } from '../render.js'
import { required, runFastshBuiltin, shellQuote, withOutcome } from './common.js'

const MAX_READ_LINES = 2000
const MAX_GREP_RESULTS = 1000
const MAX_GLOB_RESULTS = 1000
const SLICE_HEADER = /^==> .*:(\d+)-(\d+) \(of (\d+)(, past EOF)?\) <==$/
const NUMBERED_LINE = /^(\d+): ?(.*)$/

function sha256(content: string | Buffer): string {
  return createHash('sha256').update(content).digest('hex')
}

function countLines(text: string): number {
  if (text === '') return 0
  const parts = text.split('\n')
  return text.endsWith('\n') ? parts.length - 1 : parts.length
}

function policyOf(info: ExecInfo): PathPolicy {
  return {
    mode: info.mode,
    workspaceRoot: info.workspaceRoot,
    additionalWritableRoots: info.additionalWritableRoots,
  }
}

function displayPath(info: ExecInfo, absolute: string): string {
  const rel = path.relative(info.cwd, absolute)
  if (rel === '') return '.'
  if (path.isAbsolute(rel) || rel === '..' || rel.startsWith('..' + path.sep))
    return absolute.replace(/\\/g, '/')
  return rel.split(path.sep).join('/')
}

function fileNotFound(rawPath: string, detail: string): ToolError {
  return new ToolError('E_NOT_FOUND', `file not found: ${rawPath}`, {
    details: { detail: detail.slice(0, 400) },
  })
}

function writeAtomic(target: string, content: string, createDirs: boolean): void {
  const dir = path.dirname(target)
  if (createDirs) mkdirSync(dir, { recursive: true })
  const tmp = path.join(dir, `.${path.basename(target)}.${randomBytes(4).toString('hex')}.tmp`)
  try {
    writeFileSync(tmp, content, 'utf8')
    renameSync(tmp, target)
  } catch (error) {
    try {
      unlinkSync(tmp)
    } catch {
      // ignore cleanup failure
    }
    throw new ToolError(
      'E_INTERNAL',
      `failed to write ${path.basename(target)}: ${error instanceof Error ? error.message : String(error)}`,
    )
  }
}

// ---------------------------------------------------------------------------
// fastfs_read
// ---------------------------------------------------------------------------

export type ReadLine = { line: number; text: string }

export type ReadData = {
  path: string
  startLine: number
  endLine: number
  totalLines: number
  lines: ReadLine[]
  truncated: boolean
  etag: string
  outline: string | null
}

const READ_LINE_SCHEMA = objectSchema({
  line: required({ type: 'integer' }),
  text: required({ type: 'string' }),
})

const READ_SCHEMA = objectSchema({
  path: required({ type: 'string' }),
  startLine: required({ type: 'integer' }),
  endLine: required({ type: 'integer' }),
  totalLines: required({ type: 'integer' }),
  lines: required({ type: 'array', items: READ_LINE_SCHEMA }),
  truncated: required({ type: 'boolean' }),
  etag: required({ type: 'string' }),
  outline: required(nullable({ type: 'string' })),
})

function renderRead(data: ReadData): string {
  const lines: string[] = []
  lines.push(
    `==> ${data.path}:${data.startLine}-${data.endLine} (of ${data.totalLines}) <==` +
      (data.truncated ? ' [truncated]' : ''),
  )
  if (data.outline !== null) {
    if (data.outline !== '') lines.push(data.outline)
  } else {
    for (const item of data.lines) lines.push(`${item.line}: ${item.text}`)
  }
  lines.push(`[etag ${data.etag}]`)
  return lines.join('\n')
}

function createReadTool(rt: FastshRuntime): ToolDefinition {
  return defineTool({
    name: 'fastfs_read',
    guidance: {
      order: 'TOOL_READ',
      text: 'Prefer fastfs_read over read or shell commands like cat, sed, head, or tail to inspect text files; use startLine/endLine/maxLines and outline for large files.',
    },
    description:
      'Read a file inside the workspace through FastSH slice (line-numbered ranges) or outline (symbol outline). Returns structured lines with total line count and the file sha256 etag usable as expectedEtag for fastfs_edit/fastfs_patch/fastfs_write.',
    parameters: {
      path: {
        type: 'string',
        required: true,
        description: 'File path (relative to the session cwd or absolute)',
      },
      startLine: { type: 'integer', description: 'First line to read (1-based, default 1)' },
      endLine: {
        type: 'integer',
        description: 'Last line to read (inclusive); capped by maxLines',
      },
      maxLines: {
        type: 'integer',
        description: `Maximum lines to return (default 200, max ${MAX_READ_LINES})`,
      },
      outline: { type: 'boolean', description: 'Return a symbol outline instead of file content' },
    },
    output: {
      schema: outcomeSchema(READ_SCHEMA),
      render: (_args, value) => renderOutcome(value as Outcome<ReadData>, renderRead),
    },
    isConcurrencySafe: () => true,
    execute: withOutcome('fastfs_read', async (args, exec) => {
      const info = await rt.execInfo(exec)
      const guarded = guardPath(args.path, info.cwd, policyOf(info), 'read')
      const absolute = guarded.absolute
      if (!existsSync(absolute)) throw new ToolError('E_NOT_FOUND', `file not found: ${args.path}`)
      let stat
      try {
        stat = statSync(absolute)
      } catch {
        throw new ToolError('E_NOT_FOUND', `file not found: ${args.path}`)
      }
      if (stat.isDirectory())
        throw new ToolError('E_INVALID_ARGS', `path is a directory: ${args.path}`)
      const buffer = readFileSync(absolute)
      const text = buffer.toString('utf8')
      const totalLines = countLines(text)
      const etag = sha256(buffer)
      const shownPath = displayPath(info, absolute)
      if (args.outline === true) {
        const parsed = await runFastshBuiltin(rt, info, `outline ${shellQuote(absolute)}`, {
          signal: exec.signal,
        })
        if (parsed.exitCode !== 0 && (parsed.stderr.trim() !== '' || parsed.stdout.trim() === '')) {
          const detail = parsed.stderr.trim() || parsed.stdout.trim()
          if (/os error 2|找不到|no such file/i.test(detail)) throw fileNotFound(args.path, detail)
          throw new ToolError('E_INTERNAL', `fastsh outline failed: ${detail.slice(0, 400)}`)
        }
        return {
          path: shownPath,
          startLine: 1,
          endLine: totalLines,
          totalLines,
          lines: [],
          truncated: false,
          etag,
          outline: parsed.stdout.trimEnd(),
        } satisfies ReadData
      }
      const startLine = Math.max(1, Math.floor(args.startLine ?? 1))
      const maxLines = Math.min(MAX_READ_LINES, Math.max(1, Math.floor(args.maxLines ?? 200)))
      const requestedEnd =
        args.endLine !== undefined ? Math.floor(args.endLine) : startLine + maxLines - 1
      const endLine = Math.min(requestedEnd, startLine + maxLines - 1)
      if (endLine < startLine)
        throw new ToolError('E_INVALID_ARGS', 'endLine must be greater than or equal to startLine')
      if (totalLines === 0) {
        return {
          path: shownPath,
          startLine,
          endLine,
          totalLines: 0,
          lines: [],
          truncated: false,
          etag,
          outline: null,
        } satisfies ReadData
      }
      const parsed = await runFastshBuiltin(
        rt,
        info,
        `slice ${shellQuote(absolute)}:${startLine}-${endLine}`,
        { signal: exec.signal },
      )
      if (parsed.exitCode !== 0) {
        const detail = parsed.stderr.trim() || parsed.stdout.trim()
        if (/os error 2|找不到|no such file/i.test(detail)) throw fileNotFound(args.path, detail)
        throw new ToolError('E_INTERNAL', `fastsh slice failed: ${detail.slice(0, 400)}`)
      }
      const outLines = parsed.stdout.split('\n')
      const headerIndex = outLines.findIndex((line) => SLICE_HEADER.test(line.trim()))
      if (headerIndex < 0) {
        if (outLines.join('').trim() === '' && startLine > totalLines) {
          return {
            path: shownPath,
            startLine,
            endLine,
            totalLines,
            lines: [],
            truncated: false,
            etag,
            outline: null,
          } satisfies ReadData
        }
        throw new ToolError('E_SHELL_PARSE_ERROR', 'could not parse fastsh slice header')
      }
      const headerMatch = SLICE_HEADER.exec(outLines[headerIndex].trim())
      const reportedTotal = headerMatch !== null ? Number(headerMatch[3]) : totalLines
      const pastEof = headerMatch !== null && headerMatch[4] !== undefined
      const lines: ReadLine[] = []
      for (const raw of outLines.slice(headerIndex + 1)) {
        if (raw === '') continue
        const match = NUMBERED_LINE.exec(raw)
        if (match === null) continue
        lines.push({ line: Number(match[1]), text: match[2] })
      }
      const lastLine = lines.length > 0 ? lines[lines.length - 1].line : startLine - 1
      const truncated = !pastEof && lastLine < reportedTotal
      return {
        path: shownPath,
        startLine,
        endLine: lines.length > 0 ? lastLine : endLine,
        totalLines: reportedTotal,
        lines,
        truncated,
        etag,
        outline: null,
      } satisfies ReadData
    }),
  })
}

// ---------------------------------------------------------------------------
// fastfs_grep
// ---------------------------------------------------------------------------

export type GrepMatch = { file: string; line: number; text: string }
export type GrepData = {
  pattern: string
  path: string
  matches: GrepMatch[]
  count: number
  truncated: boolean
}

const GREP_MATCH_SCHEMA = objectSchema({
  file: required({ type: 'string' }),
  line: required({ type: 'integer' }),
  text: required({ type: 'string' }),
})

const GREP_SCHEMA = objectSchema({
  pattern: required({ type: 'string' }),
  path: required({ type: 'string' }),
  matches: required({ type: 'array', items: GREP_MATCH_SCHEMA }),
  count: required({ type: 'integer' }),
  truncated: required({ type: 'boolean' }),
})

function renderGrep(data: GrepData): string {
  const lines = data.matches.map((match) => `${match.file}:${match.line}:${match.text}`)
  if (lines.length === 0)
    lines.push(`[no matches for ${JSON.stringify(data.pattern)} in ${data.path}]`)
  if (data.truncated) lines.push(`[truncated to ${data.count} matches]`)
  return lines.join('\n')
}

function createGrepTool(rt: FastshRuntime): ToolDefinition {
  return defineTool({
    name: 'fastfs_grep',
    guidance: {
      order: 'TOOL_GREP',
      text: 'Prefer fastfs_grep over grep, rg, or shell grep to search file contents.',
    },
    description:
      'Search file contents with the FastSH built-in ripgrep. Returns structured matches {file, line, text}. Supports case-insensitive and fixed-string search, a glob filter, and a result cap.',
    parameters: {
      pattern: {
        type: 'string',
        required: true,
        description: 'Regular expression (or literal string with fixedStrings) to search for',
      },
      path: { type: 'string', description: 'File or directory to search (default: session cwd)' },
      glob: { type: 'string', description: "Glob filter, e.g. '*.ts'" },
      ignoreCase: { type: 'boolean', description: 'Case-insensitive search' },
      fixedStrings: { type: 'boolean', description: 'Treat pattern as a literal string' },
      maxResults: {
        type: 'integer',
        description: `Maximum matches to return (default 100, max ${MAX_GREP_RESULTS})`,
      },
    },
    output: {
      schema: outcomeSchema(GREP_SCHEMA),
      render: (_args, value) => renderOutcome(value as Outcome<GrepData>, renderGrep),
    },
    isConcurrencySafe: () => true,
    execute: withOutcome('fastfs_grep', async (args, exec) => {
      if (args.pattern === '')
        throw new ToolError('E_INVALID_ARGS', 'pattern must be a non-empty string')
      const info = await rt.execInfo(exec)
      const guarded = guardPath(args.path ?? '.', info.cwd, policyOf(info), 'read')
      if (!existsSync(guarded.absolute))
        throw new ToolError('E_NOT_FOUND', `path not found: ${args.path ?? '.'}`)
      const maxResults = Math.min(MAX_GREP_RESULTS, Math.max(1, Math.floor(args.maxResults ?? 100)))
      const flags: string[] = ['-n', '--no-heading', '-H']
      if (args.ignoreCase === true) flags.push('-i')
      if (args.fixedStrings === true) flags.push('-F')
      if (args.glob !== undefined && args.glob !== '') flags.push('-g', shellQuote(args.glob))
      const cmd = `rg ${flags.join(' ')} -e ${shellQuote(args.pattern)} ${shellQuote(guarded.absolute)} | head -n ${maxResults + 1}`
      const parsed = await runFastshBuiltin(rt, info, cmd, { signal: exec.signal })
      const rawLines = parsed.stdout.split('\n').filter((line) => line !== '')
      const matches: GrepMatch[] = []
      for (const raw of rawLines) {
        const match = /^(.+?):(\d+):(.*)$/.exec(raw)
        if (match === null) continue
        matches.push({ file: displayPath(info, match[1]), line: Number(match[2]), text: match[3] })
      }
      if (matches.length === 0 && parsed.stderr.trim() !== '') {
        throw new ToolError('E_INVALID_ARGS', `rg failed: ${parsed.stderr.trim().slice(0, 500)}`)
      }
      const truncated = matches.length > maxResults
      const kept = truncated ? matches.slice(0, maxResults) : matches
      return {
        pattern: args.pattern,
        path: displayPath(info, guarded.absolute),
        matches: kept,
        count: kept.length,
        truncated,
      } satisfies GrepData
    }),
  })
}

// ---------------------------------------------------------------------------
// fastfs_glob
// ---------------------------------------------------------------------------

export type GlobData = {
  path: string
  pattern: string
  files: string[]
  count: number
  truncated: boolean
}

const GLOB_SCHEMA = objectSchema({
  path: required({ type: 'string' }),
  pattern: required({ type: 'string' }),
  files: required({ type: 'array', items: { type: 'string' } }),
  count: required({ type: 'integer' }),
  truncated: required({ type: 'boolean' }),
})

function renderGlob(data: GlobData): string {
  const lines = [...data.files]
  if (lines.length === 0)
    lines.push(`[no files matching ${JSON.stringify(data.pattern)} in ${data.path}]`)
  if (data.truncated) lines.push(`[truncated to ${data.count} files]`)
  return lines.join('\n')
}

function createGlobTool(rt: FastshRuntime): ToolDefinition {
  return defineTool({
    name: 'fastfs_glob',
    guidance: {
      order: 'TOOL_GLOB',
      text: 'Prefer fastfs_glob over glob or shell find to discover files by path pattern.',
    },
    description:
      'Find files by glob pattern with the FastSH built-in fd. Returns structured file paths relative to the session cwd (or absolute when outside it).',
    parameters: {
      pattern: {
        type: 'string',
        required: true,
        description: "Glob pattern, e.g. '*.ts' or 'src/**/*.test.ts'",
      },
      path: { type: 'string', description: 'Directory to search (default: session cwd)' },
      maxResults: {
        type: 'integer',
        description: `Maximum files to return (default 100, max ${MAX_GLOB_RESULTS})`,
      },
      filesOnly: { type: 'boolean', description: 'Only return files (default true)' },
    },
    output: {
      schema: outcomeSchema(GLOB_SCHEMA),
      render: (_args, value) => renderOutcome(value as Outcome<GlobData>, renderGlob),
    },
    isConcurrencySafe: () => true,
    execute: withOutcome('fastfs_glob', async (args, exec) => {
      if (args.pattern === '')
        throw new ToolError('E_INVALID_ARGS', 'pattern must be a non-empty string')
      const info = await rt.execInfo(exec)
      const guarded = guardPath(args.path ?? '.', info.cwd, policyOf(info), 'read')
      if (!existsSync(guarded.absolute))
        throw new ToolError('E_NOT_FOUND', `directory not found: ${args.path ?? '.'}`)
      if (!statSync(guarded.absolute).isDirectory())
        throw new ToolError('E_INVALID_ARGS', `path is not a directory: ${args.path ?? '.'}`)
      const maxResults = Math.min(MAX_GLOB_RESULTS, Math.max(1, Math.floor(args.maxResults ?? 100)))
      const filesOnly = args.filesOnly !== false
      const cmd = `fd --max-results ${maxResults + 1} ${filesOnly ? '-t f ' : ''}-g ${shellQuote(args.pattern)} .`
      const parsed = await runFastshBuiltin(rt, info, cmd, {
        cwd: guarded.absolute,
        signal: exec.signal,
      })
      if (parsed.exitCode !== 0 && parsed.stderr.trim() !== '') {
        throw new ToolError('E_INVALID_ARGS', `fd failed: ${parsed.stderr.trim().slice(0, 500)}`)
      }
      const rawLines = parsed.stdout
        .split('\n')
        .map((line) => line.trim())
        .filter((line) => line !== '')
      const truncated = rawLines.length > maxResults
      const kept = truncated ? rawLines.slice(0, maxResults) : rawLines
      const files = kept.map((line) => displayPath(info, path.resolve(guarded.absolute, line)))
      return {
        path: displayPath(info, guarded.absolute),
        pattern: args.pattern,
        files,
        count: files.length,
        truncated,
      } satisfies GlobData
    }),
  })
}

// ---------------------------------------------------------------------------
// fastfs_stat
// ---------------------------------------------------------------------------

export type StatData = {
  path: string
  exists: boolean
  kind: string | null
  size: number | null
  mtimeMs: number | null
  etag: string | null
  isSymlink: boolean
}

const STAT_SCHEMA = objectSchema({
  path: required({ type: 'string' }),
  exists: required({ type: 'boolean' }),
  kind: required(nullable({ type: 'string' })),
  size: required(nullable({ type: 'integer' })),
  mtimeMs: required(nullable({ type: 'number' })),
  etag: required(nullable({ type: 'string' })),
  isSymlink: required({ type: 'boolean' }),
})

function renderStat(data: StatData): string {
  if (!data.exists) return `${data.path}: not found`
  const parts = [
    data.kind ?? 'unknown',
    `${data.size ?? 0} bytes`,
    data.mtimeMs !== null ? new Date(data.mtimeMs).toISOString() : 'unknown mtime',
  ]
  if (data.isSymlink) parts.push('symlink')
  if (data.etag !== null) parts.push(`etag ${data.etag}`)
  return `${data.path}: ${parts.join(' · ')}`
}

function createStatTool(rt: FastshRuntime): ToolDefinition {
  return defineTool({
    name: 'fastfs_stat',
    guidance: {
      order: 'TOOL_READ',
      text: 'Use fastfs_stat to inspect file or directory metadata and sha256 etags instead of shell commands.',
    },
    description:
      'Stat a path inside the workspace (Node fs): existence, kind, size, mtime, symlink flag and sha256 etag for regular files.',
    parameters: {
      path: { type: 'string', required: true, description: 'Path to inspect' },
    },
    output: {
      schema: outcomeSchema(STAT_SCHEMA),
      render: (_args, value) => renderOutcome(value as Outcome<StatData>, renderStat),
    },
    isConcurrencySafe: () => true,
    execute: withOutcome('fastfs_stat', async (args, exec) => {
      const info = await rt.execInfo(exec)
      const guarded = guardPath(args.path, info.cwd, policyOf(info), 'read')
      const shown = displayPath(info, guarded.absolute)
      if (!existsSync(guarded.absolute)) {
        return {
          path: shown,
          exists: false,
          kind: null,
          size: null,
          mtimeMs: null,
          etag: null,
          isSymlink: false,
        } satisfies StatData
      }
      let isSymlink = false
      try {
        isSymlink = lstatSync(guarded.absolute).isSymbolicLink()
      } catch {
        isSymlink = false
      }
      const stat = statSync(guarded.absolute)
      const kind = stat.isDirectory() ? 'directory' : stat.isFile() ? 'file' : 'other'
      const etag = stat.isFile() ? sha256(readFileSync(guarded.absolute)) : null
      return {
        path: shown,
        exists: true,
        kind,
        size: stat.size,
        mtimeMs: stat.mtimeMs,
        etag,
        isSymlink,
      } satisfies StatData
    }),
  })
}

// ---------------------------------------------------------------------------
// fastfs_write / fastfs_edit / fastfs_patch
// ---------------------------------------------------------------------------

export type WriteData = {
  path: string
  bytes: number
  lines: number
  etag: string
  created: boolean
  dryRun: boolean
}
export type EditData = {
  path: string
  applied: number
  bytes: number
  lines: number
  etag: string
  dryRun: boolean
}
export type PatchFileResult = {
  path: string
  action: string
  bytes: number | null
  etag: string | null
}
export type PatchData = { files: PatchFileResult[]; dryRun: boolean }

const WRITE_SCHEMA = objectSchema({
  path: required({ type: 'string' }),
  bytes: required({ type: 'integer' }),
  lines: required({ type: 'integer' }),
  etag: required({ type: 'string' }),
  created: required({ type: 'boolean' }),
  dryRun: required({ type: 'boolean' }),
})

const EDIT_SCHEMA = objectSchema({
  path: required({ type: 'string' }),
  applied: required({ type: 'integer' }),
  bytes: required({ type: 'integer' }),
  lines: required({ type: 'integer' }),
  etag: required({ type: 'string' }),
  dryRun: required({ type: 'boolean' }),
})

const PATCH_FILE_SCHEMA = objectSchema({
  path: required({ type: 'string' }),
  action: required({ type: 'string' }),
  bytes: required(nullable({ type: 'integer' })),
  etag: required(nullable({ type: 'string' })),
})

const PATCH_SCHEMA = objectSchema({
  files: required({ type: 'array', items: PATCH_FILE_SCHEMA }),
  dryRun: required({ type: 'boolean' }),
})

const EDIT_INPUT_SCHEMA = objectSchema({
  oldText: required({ type: 'string', description: 'Exact existing text to replace' }),
  newText: required({ type: 'string', description: 'Replacement text' }),
  replaceAll: {
    type: 'boolean',
    description: 'Replace every occurrence instead of requiring exactly one',
  },
})

const PATCH_FILE_INPUT_SCHEMA = objectSchema({
  path: required({ type: 'string', description: 'Target file path' }),
  content: { type: 'string', description: 'Full new file content (create or overwrite)' },
  edits: {
    type: 'array',
    items: EDIT_INPUT_SCHEMA,
    description: 'Exact-text edits applied in order',
  },
  expectedEtag: { type: 'string', description: 'Expected current sha256 etag (optimistic lock)' },
  delete: { type: 'boolean', description: 'Delete the file' },
})

interface EditInput {
  oldText: string
  newText: string
  replaceAll?: boolean
}
interface PatchFileInput {
  path: string
  content?: string
  edits?: EditInput[]
  expectedEtag?: string
  delete?: boolean
}

function renderWrite(data: WriteData): string {
  return `${data.dryRun ? '[dry-run] ' : ''}${data.created ? 'created' : 'wrote'} ${data.path} · ${data.bytes} bytes · ${data.lines} lines · etag ${data.etag}`
}

function renderEdit(data: EditData): string {
  return `${data.dryRun ? '[dry-run] ' : ''}applied ${data.applied} edit(s) to ${data.path} · ${data.bytes} bytes · ${data.lines} lines · etag ${data.etag}`
}

function renderPatch(data: PatchData): string {
  const lines = data.files.map(
    (file) =>
      `${data.dryRun ? '[dry-run] ' : ''}${file.action} ${file.path}${file.etag !== null ? ` · etag ${file.etag}` : ''}`,
  )
  if (lines.length === 0) lines.push('[no files in patch]')
  return lines.join('\n')
}

function assertExpectedEtag(
  absolute: string,
  expectedEtag: string | undefined,
  display: string,
): string | null {
  const exists = existsSync(absolute)
  const actual = exists ? sha256(readFileSync(absolute)) : null
  if (expectedEtag !== undefined) {
    if (actual === null || actual !== expectedEtag) {
      throw new ToolError('E_ETAG_CONFLICT', `etag mismatch for ${display}`, {
        details: { path: display, expectedEtag, actualEtag: actual },
      })
    }
  }
  return actual
}

function applyEdits(
  content: string,
  edits: readonly EditInput[],
  display: string,
): { content: string; applied: number } {
  let current = content
  let applied = 0
  for (let index = 0; index < edits.length; index += 1) {
    const edit = edits[index]
    if (typeof edit.oldText !== 'string' || edit.oldText === '') {
      throw new ToolError('E_INVALID_ARGS', `edits[${index}].oldText must be a non-empty string`)
    }
    if (typeof edit.newText !== 'string') {
      throw new ToolError('E_INVALID_ARGS', `edits[${index}].newText must be a string`)
    }
    const first = current.indexOf(edit.oldText)
    if (first < 0) {
      throw new ToolError('E_PATCH_MISMATCH', `edits[${index}] did not match ${display}`, {
        details: { path: display, index, oldText: edit.oldText.slice(0, 200) },
      })
    }
    if (edit.replaceAll === true) {
      const parts = current.split(edit.oldText)
      applied += parts.length - 1
      current = parts.join(edit.newText)
      continue
    }
    const second = current.indexOf(edit.oldText, first + edit.oldText.length)
    if (second >= 0) {
      throw new ToolError(
        'E_PATCH_MISMATCH',
        `edits[${index}] matched more than once in ${display}; add context or set replaceAll`,
        {
          details: { path: display, index, oldText: edit.oldText.slice(0, 200) },
        },
      )
    }
    current = current.slice(0, first) + edit.newText + current.slice(first + edit.oldText.length)
    applied += 1
  }
  return { content: current, applied }
}

function createWriteTool(rt: FastshRuntime): ToolDefinition {
  return defineTool({
    name: 'fastfs_write',
    guidance: {
      order: 'TOOL_WRITE',
      text: 'Prefer fastfs_write over write or shell redirection to create or replace files; read an existing file before overwriting and pass expectedEtag to detect concurrent changes.',
    },
    description:
      'Create or overwrite a file inside the workspace with an atomic write (temp file + rename). Pass expectedEtag from fastfs_read/fastfs_stat to fail with E_ETAG_CONFLICT when the file changed. Set dryRun to validate without writing. Blocked in read-only sandbox mode.',
    parameters: {
      path: { type: 'string', required: true, description: 'File path to write' },
      content: { type: 'string', required: true, description: 'Full new file content' },
      expectedEtag: {
        type: 'string',
        description: 'Expected current sha256 etag (optimistic lock)',
      },
      createDirs: {
        type: 'boolean',
        description: 'Create missing parent directories (default true)',
      },
      dryRun: { type: 'boolean', description: 'Validate and compute the etag without writing' },
    },
    output: {
      schema: outcomeSchema(WRITE_SCHEMA),
      render: (_args, value) => renderOutcome(value as Outcome<WriteData>, renderWrite),
    },
    execute: withOutcome('fastfs_write', async (args, exec) => {
      const info = await rt.execInfo(exec)
      const guarded = guardPath(args.path, info.cwd, policyOf(info), 'write')
      const shown = displayPath(info, guarded.absolute)
      const created = !existsSync(guarded.absolute)
      assertExpectedEtag(guarded.absolute, args.expectedEtag, shown)
      const dryRun = args.dryRun === true
      if (!dryRun) writeAtomic(guarded.absolute, args.content, args.createDirs !== false)
      return {
        path: shown,
        bytes: Buffer.byteLength(args.content, 'utf8'),
        lines: countLines(args.content),
        etag: sha256(args.content),
        created,
        dryRun,
      } satisfies WriteData
    }),
  })
}

function createEditTool(rt: FastshRuntime): ToolDefinition {
  return defineTool({
    name: 'fastfs_edit',
    guidance: {
      order: 'TOOL_EDIT',
      text: 'Prefer fastfs_edit over edit or sed for targeted text replacements; read the file before editing unless you just created or edited it in this session.',
    },
    description:
      'Apply exact-text edits to an existing file (atomic write). Each edit must match exactly once unless replaceAll is true; otherwise E_PATCH_MISMATCH is returned and nothing is written. Supports expectedEtag and dryRun. Blocked in read-only sandbox mode.',
    parameters: {
      path: { type: 'string', required: true, description: 'File path to edit' },
      edits: {
        type: 'array',
        items: EDIT_INPUT_SCHEMA,
        required: true,
        description: 'Exact-text edits applied in order',
      },
      expectedEtag: {
        type: 'string',
        description: 'Expected current sha256 etag (optimistic lock)',
      },
      dryRun: { type: 'boolean', description: 'Validate edits without writing' },
    },
    output: {
      schema: outcomeSchema(EDIT_SCHEMA),
      render: (_args, value) => renderOutcome(value as Outcome<EditData>, renderEdit),
    },
    execute: withOutcome('fastfs_edit', async (args, exec) => {
      if (!Array.isArray(args.edits) || args.edits.length === 0) {
        throw new ToolError('E_INVALID_ARGS', 'edits must contain at least one edit')
      }
      const info = await rt.execInfo(exec)
      const guarded = guardPath(args.path, info.cwd, policyOf(info), 'write')
      const shown = displayPath(info, guarded.absolute)
      if (!existsSync(guarded.absolute))
        throw new ToolError('E_NOT_FOUND', `file not found: ${args.path}`)
      if (statSync(guarded.absolute).isDirectory())
        throw new ToolError('E_INVALID_ARGS', `path is a directory: ${args.path}`)
      assertExpectedEtag(guarded.absolute, args.expectedEtag, shown)
      const original = readFileSync(guarded.absolute, 'utf8')
      const result = applyEdits(original, args.edits, shown)
      const dryRun = args.dryRun === true
      if (!dryRun) writeAtomic(guarded.absolute, result.content, false)
      return {
        path: shown,
        applied: result.applied,
        bytes: Buffer.byteLength(result.content, 'utf8'),
        lines: countLines(result.content),
        etag: sha256(result.content),
        dryRun,
      } satisfies EditData
    }),
  })
}

function createPatchTool(rt: FastshRuntime): ToolDefinition {
  return defineTool({
    name: 'fastfs_patch',
    guidance: {
      order: 'TOOL_APPLY_PATCH',
      text: 'Prefer fastfs_patch over apply_patch or separate fastfs_edit calls for changes across files or separated regions; use dryRun to validate first.',
    },
    description:
      'Apply an all-or-nothing multi-file patch: each entry sets full content, applies exact-text edits, or deletes a file. Every file is validated first (etag lock, edit matches, path guard); if any entry fails nothing is written. dryRun reports the planned actions without touching disk. Blocked in read-only sandbox mode.',
    parameters: {
      files: {
        type: 'array',
        items: PATCH_FILE_INPUT_SCHEMA,
        required: true,
        description: 'File operations to apply atomically',
      },
      dryRun: { type: 'boolean', description: 'Validate the whole patch without writing' },
      createDirs: {
        type: 'boolean',
        description: 'Create missing parent directories for new files (default true)',
      },
    },
    output: {
      schema: outcomeSchema(PATCH_SCHEMA),
      render: (_args, value) => renderOutcome(value as Outcome<PatchData>, renderPatch),
    },
    execute: withOutcome('fastfs_patch', async (args, exec) => {
      const files = args.files as PatchFileInput[]
      if (!Array.isArray(files) || files.length === 0) {
        throw new ToolError('E_INVALID_ARGS', 'files must contain at least one file operation')
      }
      const info = await rt.execInfo(exec)
      const policy = policyOf(info)
      const dryRun = args.dryRun === true
      const createDirs = args.createDirs !== false
      interface Plan {
        absolute: string
        shown: string
        action: 'create' | 'update' | 'delete'
        content: string | null
        bytes: number | null
        etag: string | null
      }
      const plans: Plan[] = []
      for (const entry of files) {
        if (typeof entry?.path !== 'string' || entry.path === '') {
          throw new ToolError('E_INVALID_ARGS', 'every patch entry requires a path')
        }
        const guarded = guardPath(entry.path, info.cwd, policy, 'write')
        const shown = displayPath(info, guarded.absolute)
        const exists = existsSync(guarded.absolute)
        if (exists && statSync(guarded.absolute).isDirectory()) {
          throw new ToolError('E_INVALID_ARGS', `target is a directory: ${entry.path}`)
        }
        assertExpectedEtag(guarded.absolute, entry.expectedEtag, shown)
        const hasContent = typeof entry.content === 'string'
        const hasEdits = Array.isArray(entry.edits) && entry.edits.length > 0
        const deleting = entry.delete === true
        const modes = [hasContent, hasEdits, deleting].filter(Boolean).length
        if (modes !== 1) {
          throw new ToolError(
            'E_INVALID_ARGS',
            `patch entry ${shown} must specify exactly one of content, edits, or delete`,
          )
        }
        if (deleting) {
          if (!exists) throw new ToolError('E_NOT_FOUND', `file not found: ${entry.path}`)
          plans.push({
            absolute: guarded.absolute,
            shown,
            action: 'delete',
            content: null,
            bytes: null,
            etag: null,
          })
          continue
        }
        if (hasContent) {
          const content = entry.content as string
          plans.push({
            absolute: guarded.absolute,
            shown,
            action: exists ? 'update' : 'create',
            content,
            bytes: Buffer.byteLength(content, 'utf8'),
            etag: sha256(content),
          })
          continue
        }
        if (!exists) throw new ToolError('E_NOT_FOUND', `file not found: ${entry.path}`)
        const original = readFileSync(guarded.absolute, 'utf8')
        const result = applyEdits(original, entry.edits as EditInput[], shown)
        plans.push({
          absolute: guarded.absolute,
          shown,
          action: 'update',
          content: result.content,
          bytes: Buffer.byteLength(result.content, 'utf8'),
          etag: sha256(result.content),
        })
      }
      if (!dryRun) {
        for (const plan of plans) {
          if (plan.action === 'delete') {
            unlinkSync(plan.absolute)
          } else if (plan.content !== null) {
            writeAtomic(plan.absolute, plan.content, createDirs)
          }
        }
      }
      return {
        files: plans.map((plan) => ({
          path: plan.shown,
          action: plan.action,
          bytes: plan.bytes,
          etag: plan.etag,
        })),
        dryRun,
      } satisfies PatchData
    }),
  })
}

export function createFileTools(rt: FastshRuntime): ToolDefinition[] {
  return [
    createReadTool(rt),
    createGrepTool(rt),
    createGlobTool(rt),
    createStatTool(rt),
    createWriteTool(rt),
    createEditTool(rt),
    createPatchTool(rt),
  ]
}

export {
  createReadTool,
  createGrepTool,
  createGlobTool,
  createStatTool,
  createWriteTool,
  createEditTool,
  createPatchTool,
}
