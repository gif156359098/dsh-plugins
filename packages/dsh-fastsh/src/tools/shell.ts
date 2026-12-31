import { defineTool, type ToolDefinition } from '@deepseek-ai/dsh-tools'
import { parseBatchText, parseRunText, parseSessionText } from '../fastsh/parse.js'
import { guardCwd, guardPath } from '../path-guard.js'
import type { FastshRuntime } from '../runtime.js'
import { clampTimeout } from '../runtime.js'
import { ToolError, type Outcome } from '../types.js'
import { nullable, objectSchema, outcomeSchema } from '../outcome-schema.js'
import { renderOutcome } from '../render.js'
import {
  DEFAULT_INLINE_BYTES,
  MAX_INLINE_BYTES,
  MAX_SESSION_WAIT_MS,
  clampInlineBytes,
  enforceRisk,
  required,
  withOutcome,
} from './common.js'

// ---------------------------------------------------------------------------
// fastsh_run
// ---------------------------------------------------------------------------

export type ShellRunData = {
  stdout: string
  stderr: string
  exitCode: number | null
  timedOut: boolean
  durationMs: number | null
  kind: string | null
  truncated: boolean
  resultRef: string | null
}

const SHELL_RUN_SCHEMA = objectSchema({
  stdout: required({ type: 'string' }),
  stderr: required({ type: 'string' }),
  exitCode: required(nullable({ type: 'integer' })),
  timedOut: required({ type: 'boolean' }),
  durationMs: required(nullable({ type: 'number' })),
  kind: required(nullable({ type: 'string' })),
  truncated: required({ type: 'boolean' }),
  resultRef: required(nullable({ type: 'string' })),
})

function renderShellRun(data: ShellRunData): string {
  const lines: string[] = []
  const status = data.timedOut ? 'timed out' : `exit ${data.exitCode ?? 'null'}`
  lines.push(
    `[${status}${data.durationMs !== null ? ` · ${data.durationMs}ms` : ''}${data.kind ? ` · ${data.kind}` : ''}]`,
  )
  if (data.stdout !== '')
    lines.push(
      data.stdout.length > 8000
        ? data.stdout.slice(0, 8000) + '\n... [stdout clipped]'
        : data.stdout,
    )
  if (data.stderr !== '')
    lines.push(
      '[stderr]',
      data.stderr.length > 4000
        ? data.stderr.slice(0, 4000) + '\n... [stderr clipped]'
        : data.stderr,
    )
  if (data.truncated) {
    lines.push(
      data.resultRef !== null
        ? `[output truncated; full output stored as ${data.resultRef}; use result_page to read it]`
        : '[output truncated]',
    )
  }
  return lines.join('\n')
}

function createRunTool(rt: FastshRuntime): ToolDefinition {
  return defineTool({
    name: 'fastsh_run',
    guidance: {
      order: 'TOOL_BASH',
      text: 'Use fastsh_run for fast, low-latency shell commands and FastSH built-ins (rg, grep, fd, slice, outline, awk, jq, sed, diff, wc, sort). Use fastsh_batch for parallel or DAG commands and fastsh_session for long-running interactive jobs. For POSIX pipelines, git, background jobs, or commands that need OS-level sandbox confinement, prefer the available official bash tool when present.',
    },
    description:
      'Run a POSIX/bash command through the FastSH engine (fast built-ins: rg, grep, fd, slice, outline, awk, jq, sed, diff, wc, sort; any Windows program also works). Returns a structured Outcome: non-zero exit codes are reported as ok:true with exitCode, while timeouts return E_TIMEOUT with partial stdout/stderr. Large output is stored in the session result store and returned as resultRef (read it with result_page). Use fastsh_batch for parallel/DAG commands and fastsh_session for long-running interactive jobs.',
    parameters: {
      cmd: {
        type: 'string',
        required: true,
        description: 'POSIX/bash command or multi-line script to run',
      },
      cwd: {
        type: 'string',
        description:
          'Working directory (relative to the session cwd, must stay inside the workspace)',
      },
      timeoutMs: {
        type: 'integer',
        description: 'Command timeout in milliseconds (defaults to the plugin timeoutMs setting)',
      },
      compact: {
        type: 'boolean',
        description: 'Fold repetitive build/test chatter and duplicate lines',
      },
      maxOutputBytes: {
        type: 'integer',
        description: `Inline output byte budget before spilling to the result store (default ${DEFAULT_INLINE_BYTES}; 0 disables capping)`,
      },
    },
    output: {
      schema: outcomeSchema(SHELL_RUN_SCHEMA),
      render: (_args, value) => renderOutcome(value as Outcome<ShellRunData>, renderShellRun),
    },
    execute: withOutcome('fastsh_run', async (args, exec) => {
      const info = await rt.execInfo(exec)
      const policy = {
        mode: info.mode,
        workspaceRoot: info.workspaceRoot,
        additionalWritableRoots: info.additionalWritableRoots,
      }
      const cwd = guardCwd(args.cwd ?? '.', info.cwd, policy)
      await enforceRisk(rt, exec, info, 'fastsh_run', [args.cmd])
      const timeoutMs = clampTimeout(args.timeoutMs, rt.settings.timeoutMs)
      const maxBytes = clampInlineBytes(args.maxOutputBytes, DEFAULT_INLINE_BYTES)
      const result = await rt.callTool(
        info,
        'run',
        {
          cmd: args.cmd,
          cwd,
          timeout_ms: timeoutMs,
          max_output_bytes: maxBytes,
          ...(args.compact === true ? { compact: true } : {}),
        },
        { timeoutMs: timeoutMs + 15000, signal: exec.signal },
      )
      const parsed = parseRunText(result.text, result.isError)
      const adopted =
        parsed.spill !== undefined ? rt.results.adoptSpill(info.sessionId, parsed.spill) : undefined
      const data: ShellRunData = {
        stdout: parsed.stdout,
        stderr: parsed.stderr,
        exitCode: parsed.exitCode,
        timedOut: parsed.timedOut,
        durationMs: parsed.durationMs,
        kind: parsed.kind,
        truncated: adopted?.truncated ?? false,
        resultRef: adopted?.handle ?? null,
      }
      if (parsed.timedOut) {
        throw new ToolError('E_TIMEOUT', `command timed out after ${timeoutMs}ms`, {
          retryable: true,
          details: {
            stdout: parsed.stdout,
            stderr: parsed.stderr,
            timeoutMs,
            ...(data.resultRef !== null ? { resultRef: data.resultRef } : {}),
          },
        })
      }
      return data
    }),
  })
}

// ---------------------------------------------------------------------------
// fastsh_batch
// ---------------------------------------------------------------------------

export type BatchJobData = {
  index: number
  id: string | null
  cmd: string
  exitCode: number | null
  ok: boolean
  skipped: boolean
  timedOut: boolean
  durationMs: number | null
  kind: string | null
  stdout: string
  stderr: string
  truncated: boolean
}

export type BatchData = {
  jobs: BatchJobData[]
  total: number
  failed: number
  skipped: number
  durationMs: number | null
  truncated: boolean
  resultRef: string | null
}

const BATCH_JOB_SCHEMA = objectSchema({
  index: required({ type: 'integer' }),
  id: required(nullable({ type: 'string' })),
  cmd: required({ type: 'string' }),
  exitCode: required(nullable({ type: 'integer' })),
  ok: required({ type: 'boolean' }),
  skipped: required({ type: 'boolean' }),
  timedOut: required({ type: 'boolean' }),
  durationMs: required(nullable({ type: 'number' })),
  kind: required(nullable({ type: 'string' })),
  stdout: required({ type: 'string' }),
  stderr: required({ type: 'string' }),
  truncated: required({ type: 'boolean' }),
})

const BATCH_SCHEMA = objectSchema({
  jobs: required({ type: 'array', items: BATCH_JOB_SCHEMA }),
  total: required({ type: 'integer' }),
  failed: required({ type: 'integer' }),
  skipped: required({ type: 'integer' }),
  durationMs: required(nullable({ type: 'number' })),
  truncated: required({ type: 'boolean' }),
  resultRef: required(nullable({ type: 'string' })),
})

interface BatchJobInput {
  id?: string
  cmd: string
  after?: string[]
  after_any?: string[]
  cwd?: string
  timeoutMs?: number
  reserveOutputBytes?: number
}

const BATCH_JOB_INPUT_SCHEMA = objectSchema({
  id: { type: 'string', description: 'Job ID used by DAG dependencies and $OUT_<id> / $FILE_<id>' },
  cmd: required({ type: 'string', description: 'POSIX/bash command for this job' }),
  after: {
    type: 'array',
    items: { type: 'string' },
    description: 'Wait for these job IDs to succeed (exit 0) before starting',
  },
  after_any: {
    type: 'array',
    items: { type: 'string' },
    description: 'Wait for these job IDs to finish (any exit code) before starting',
  },
  cwd: { type: 'string', description: 'Per-job working directory' },
  timeoutMs: { type: 'integer', description: 'Per-job timeout in milliseconds' },
  reserveOutputBytes: {
    type: 'integer',
    description: 'Reserved output bytes for this job (advanced)',
  },
})

const MAX_JOB_OUTPUT_CHARS = 4000
const BATCH_INLINE_CHARS = 16000

function renderBatch(data: BatchData): string {
  const lines: string[] = []
  lines.push(
    `[${data.total} jobs · ${data.failed} failed · ${data.skipped} skipped${data.durationMs !== null ? ` · ${data.durationMs}ms` : ''}]`,
  )
  for (const job of data.jobs) {
    const label = job.id !== null ? `${job.index} · ${job.id}` : `${job.index}`
    const status = job.skipped
      ? 'skipped'
      : job.timedOut
        ? 'timed out'
        : `exit ${job.exitCode ?? 'null'}`
    lines.push(`=== [${label}] ${job.cmd} ===`.replace(/\n/g, ' '))
    lines.push(
      `[${status}${job.durationMs !== null ? ` · ${job.durationMs}ms` : ''}${job.kind ? ` · ${job.kind}` : ''}]`,
    )
    if (job.stdout !== '') lines.push(job.stdout)
    if (job.stderr !== '') lines.push('[stderr]', job.stderr)
    if (job.truncated) lines.push('[job output truncated]')
    lines.push('')
  }
  if (data.truncated) {
    lines.push(
      data.resultRef !== null
        ? `[batch output truncated; full raw output stored as ${data.resultRef}; use result_page to read it]`
        : '[batch output truncated]',
    )
  }
  return lines.join('\n').trimEnd()
}

function validateBatchJobs(jobs: readonly BatchJobInput[]): void {
  const ids = new Set<string>()
  for (const job of jobs) {
    if (typeof job.cmd !== 'string' || job.cmd.trim() === '') {
      throw new ToolError('E_INVALID_ARGS', 'every job requires a non-empty cmd')
    }
    if (job.id !== undefined) {
      if (job.id.trim() === '') throw new ToolError('E_INVALID_ARGS', 'job id must be non-empty')
      if (ids.has(job.id)) throw new ToolError('E_INVALID_ARGS', `duplicate job id: ${job.id}`)
      ids.add(job.id)
    }
  }
  for (const job of jobs) {
    for (const dep of [...(job.after ?? []), ...(job.after_any ?? [])]) {
      if (!ids.has(dep)) {
        throw new ToolError(
          'E_INVALID_ARGS',
          `job ${job.id ?? job.cmd} depends on unknown job id: ${dep}`,
        )
      }
      if (job.id !== undefined && dep === job.id) {
        throw new ToolError('E_INVALID_ARGS', `job ${job.id} cannot depend on itself`)
      }
    }
  }
  // 环检测（Kahn）并计算最大依赖深度
  const byId = new Map<string, BatchJobInput>()
  for (const job of jobs) if (job.id !== undefined) byId.set(job.id, job)
  const state = new Map<string, 'visiting' | 'done'>()
  const depth = new Map<string, number>()
  const visit = (id: string): number => {
    const current = state.get(id)
    if (current === 'visiting')
      throw new ToolError('E_INVALID_ARGS', `job dependency cycle detected at ${id}`)
    if (current === 'done') return depth.get(id) ?? 1
    state.set(id, 'visiting')
    const job = byId.get(id)
    let max = 0
    for (const dep of [...(job?.after ?? []), ...(job?.after_any ?? [])]) {
      max = Math.max(max, visit(dep))
    }
    state.set(id, 'done')
    depth.set(id, max + 1)
    return max + 1
  }
  for (const id of ids) visit(id)
}

function batchDepth(jobs: readonly BatchJobInput[]): number {
  const byId = new Map<string, BatchJobInput>()
  for (const job of jobs) if (job.id !== undefined) byId.set(job.id, job)
  const depth = new Map<string, number>()
  const visit = (id: string): number => {
    const cached = depth.get(id)
    if (cached !== undefined) return cached
    const job = byId.get(id)
    let max = 0
    for (const dep of [...(job?.after ?? []), ...(job?.after_any ?? [])])
      max = Math.max(max, visit(dep))
    depth.set(id, max + 1)
    return max + 1
  }
  let max = 1
  for (const id of byId.keys()) max = Math.max(max, visit(id))
  return max
}

function createBatchTool(rt: FastshRuntime): ToolDefinition {
  return defineTool({
    name: 'fastsh_batch',
    guidance: {
      order: 'TOOL_BASH',
      text: 'Use fastsh_batch instead of repeated fastsh_run calls when running multiple independent commands in parallel or a DAG (jobs with after/after_any and $OUT_<id> / $FILE_<id>).',
    },
    description:
      'Run multiple commands in parallel (cmds) or as a DAG (jobs with id/after/after_any and $OUT_<id> / $FILE_<id> data passing) through FastSH. Provide exactly one of cmds or jobs. Returns structured per-job results; failures are reported in the data (ok:false per job) rather than thrown. Long batch output is stored as resultRef for result_page.',
    parameters: {
      cmds: {
        type: 'array',
        items: { type: 'string' },
        description: 'Shorthand command strings run in parallel',
      },
      jobs: {
        type: 'array',
        items: BATCH_JOB_INPUT_SCHEMA,
        description: 'DAG job objects; alternative to cmds',
      },
      cwd: { type: 'string', description: 'Default working directory for all jobs' },
      timeoutMs: { type: 'integer', description: 'Default per-job timeout in milliseconds' },
      failFast: { type: 'boolean', description: 'Skip unstarted jobs after the first failure' },
      compact: {
        type: 'boolean',
        description: 'Fold repetitive build/test chatter and duplicate lines',
      },
      maxConcurrency: { type: 'integer', description: 'Maximum concurrent jobs' },
    },
    output: {
      schema: outcomeSchema(BATCH_SCHEMA),
      render: (_args, value) => renderOutcome(value as Outcome<BatchData>, renderBatch),
    },
    execute: withOutcome('fastsh_batch', async (args, exec) => {
      const hasCmds = Array.isArray(args.cmds) && args.cmds.length > 0
      const hasJobs = Array.isArray(args.jobs) && args.jobs.length > 0
      if (hasCmds === hasJobs) {
        throw new ToolError(
          'E_INVALID_ARGS',
          'provide exactly one of cmds (non-empty) or jobs (non-empty)',
        )
      }
      const jobs = hasJobs ? (args.jobs as BatchJobInput[]) : undefined
      if (hasCmds) {
        for (const cmd of args.cmds as string[]) {
          if (typeof cmd !== 'string' || cmd.trim() === '') {
            throw new ToolError('E_INVALID_ARGS', 'cmds must contain non-empty strings')
          }
        }
      }
      if (jobs !== undefined) validateBatchJobs(jobs)
      const info = await rt.execInfo(exec)
      const policy = {
        mode: info.mode,
        workspaceRoot: info.workspaceRoot,
        additionalWritableRoots: info.additionalWritableRoots,
      }
      const defaultCwd = guardCwd(args.cwd ?? '.', info.cwd, policy)
      const commands: string[] = hasCmds
        ? (args.cmds as string[])
        : (jobs ?? []).map((job) => job.cmd)
      await enforceRisk(rt, exec, info, 'fastsh_batch', commands)
      const timeoutMs = clampTimeout(args.timeoutMs, rt.settings.timeoutMs)
      const jobTimeoutMs = (value: number | undefined): number => clampTimeout(value, timeoutMs)
      const requestArgs: Record<string, unknown> = {
        cwd: defaultCwd,
        timeout_ms: timeoutMs,
        max_output_bytes: 0,
      }
      if (hasCmds) {
        requestArgs.cmds = args.cmds
      } else {
        requestArgs.jobs = (jobs ?? []).map((job) => ({
          cmd: job.cmd,
          ...(job.id !== undefined ? { id: job.id } : {}),
          ...(job.after !== undefined ? { after: job.after } : {}),
          ...(job.after_any !== undefined ? { after_any: job.after_any } : {}),
          ...(job.cwd !== undefined ? { cwd: guardCwd(job.cwd, info.cwd, policy) } : {}),
          ...(job.timeoutMs !== undefined ? { timeout_ms: jobTimeoutMs(job.timeoutMs) } : {}),
          ...(job.reserveOutputBytes !== undefined
            ? { reserve_output_bytes: job.reserveOutputBytes }
            : {}),
        }))
      }
      if (args.failFast === true) requestArgs.fail_fast = true
      if (args.compact === true) requestArgs.compact = true
      if (typeof args.maxConcurrency === 'number' && args.maxConcurrency > 0) {
        requestArgs.max_concurrency = Math.floor(args.maxConcurrency)
      }
      const depth = jobs !== undefined ? batchDepth(jobs) : 1
      const transportTimeout = Math.min(3_600_000, timeoutMs * Math.max(1, depth) + 20000)
      const result = await rt.callTool(info, 'run_batch', requestArgs, {
        timeoutMs: transportTimeout,
        signal: exec.signal,
      })
      const parsed = parseBatchText(result.text, result.isError)
      if (parsed.jobs.length === 0) {
        const message = result.text.trim().slice(0, 800)
        if (result.isError) {
          throw new ToolError('E_INVALID_ARGS', `fastsh run_batch rejected the request: ${message}`)
        }
        throw new ToolError(
          'E_SHELL_PARSE_ERROR',
          `could not parse fastsh run_batch output: ${message}`,
        )
      }
      const truncated = result.text.length > BATCH_INLINE_CHARS
      let resultRef: string | null = null
      if (truncated) {
        const meta = rt.results.put(info.sessionId, result.text, 'output')
        resultRef = meta.handle
      }
      const clipJob = (text: string): { text: string; clipped: boolean } => {
        if (!truncated && text.length <= MAX_JOB_OUTPUT_CHARS) return { text, clipped: false }
        if (text.length <= MAX_JOB_OUTPUT_CHARS) return { text, clipped: false }
        return {
          text: text.slice(0, MAX_JOB_OUTPUT_CHARS) + '\n... [job output clipped]',
          clipped: true,
        }
      }
      const jobData: BatchJobData[] = parsed.jobs.map((job) => {
        const stdout = clipJob(job.stdout)
        const stderr = clipJob(job.stderr)
        return {
          index: job.index,
          id: job.id ?? null,
          cmd: job.cmd ?? '',
          exitCode: job.exitCode,
          ok: job.ok,
          skipped: job.skipped,
          timedOut: job.timedOut,
          durationMs: job.durationMs,
          kind: job.kind,
          stdout: stdout.text,
          stderr: stderr.text,
          truncated: stdout.clipped || stderr.clipped,
        }
      })
      const failed = jobData.filter((job) => !job.ok && !job.skipped).length
      const skipped = jobData.filter((job) => job.skipped).length
      return {
        jobs: jobData,
        total: jobData.length,
        failed,
        skipped,
        durationMs: parsed.durationMs,
        truncated,
        resultRef,
      } satisfies BatchData
    }),
  })
}

// ---------------------------------------------------------------------------
// fastsh_session
// ---------------------------------------------------------------------------

export type SessionSummaryData = {
  id: string
  pid: number | null
  state: string
  exitCode: number | null
  bufferedBytes: number | null
}

export type SessionData = {
  action: string
  sessionId: string | null
  pid: number | null
  state: string | null
  exitCode: number | null
  output: string
  durationMs: number | null
  waitTimedOut: boolean
  wroteBytes: number | null
  bufferedBytes: number | null
  sessions: SessionSummaryData[]
  truncated: boolean
  resultRef: string | null
}

const SESSION_SUMMARY_SCHEMA = objectSchema({
  id: required({ type: 'string' }),
  pid: required(nullable({ type: 'integer' })),
  state: required({ type: 'string' }),
  exitCode: required(nullable({ type: 'integer' })),
  bufferedBytes: required(nullable({ type: 'integer' })),
})

const SESSION_SCHEMA = objectSchema({
  action: required({ type: 'string' }),
  sessionId: required(nullable({ type: 'string' })),
  pid: required(nullable({ type: 'integer' })),
  state: required(nullable({ type: 'string' })),
  exitCode: required(nullable({ type: 'integer' })),
  output: required({ type: 'string' }),
  durationMs: required(nullable({ type: 'number' })),
  waitTimedOut: required({ type: 'boolean' }),
  wroteBytes: required(nullable({ type: 'integer' })),
  bufferedBytes: required(nullable({ type: 'integer' })),
  sessions: required({ type: 'array', items: SESSION_SUMMARY_SCHEMA }),
  truncated: required({ type: 'boolean' }),
  resultRef: required(nullable({ type: 'string' })),
})

function renderSession(data: SessionData): string {
  const lines: string[] = []
  const head: string[] = [`action=${data.action}`]
  if (data.sessionId !== null) head.push(`session=${data.sessionId}`)
  if (data.pid !== null) head.push(`pid=${data.pid}`)
  if (data.state !== null) head.push(`state=${data.state}`)
  if (data.exitCode !== null) head.push(`exit=${data.exitCode}`)
  if (data.wroteBytes !== null) head.push(`wrote=${data.wroteBytes}B`)
  if (data.waitTimedOut) head.push('wait timed out')
  lines.push(`[${head.join(' · ')}]`)
  if (data.sessions.length > 0) {
    for (const session of data.sessions) {
      lines.push(
        `${session.id} · pid ${session.pid ?? '?'} · ${session.state}${session.exitCode !== null ? ` ${session.exitCode}` : ''} · buffered ${session.bufferedBytes ?? 0}B`,
      )
    }
  } else if (data.output !== '') {
    lines.push(
      data.output.length > 8000
        ? data.output.slice(0, 8000) + '\n... [output clipped]'
        : data.output,
    )
  }
  if (data.truncated) {
    lines.push(
      data.resultRef !== null
        ? `[output truncated; full output stored as ${data.resultRef}; use result_page to read it]`
        : '[output truncated]',
    )
  }
  return lines.join('\n')
}

function createSessionTool(rt: FastshRuntime): ToolDefinition {
  return defineTool({
    name: 'fastsh_session',
    guidance: {
      order: 'TOOL_PTY',
      text: 'Use fastsh_session to start, read, write, or kill long-running interactive processes (dev servers, REPLs) instead of blocking fastsh_run.',
    },
    description:
      'Manage long-running background processes through FastSH sessions: action start/read/write/kill/list. Requires persistent mode (when persistent is off every call is a short-lived fastsh.exe). read/write can wait with waitFor (regex, port:<N>, or @exit) and timeoutMs (max 170000).',
    parameters: {
      action: {
        type: 'string',
        enum: ['start', 'read', 'write', 'kill', 'list'],
        required: true,
        description: 'Session action',
      },
      sessionId: {
        type: 'string',
        description: 'Session ID returned by start (required for read/write/kill)',
      },
      cmd: { type: 'string', description: 'Command to launch (required for start)' },
      cwd: {
        type: 'string',
        description: 'Working directory for start (must stay inside the workspace)',
      },
      input: { type: 'string', description: 'Text to send to stdin (required for write)' },
      waitFor: {
        type: 'string',
        description: 'Regex, port:<N>, or @exit to wait for (start/read/write)',
      },
      timeoutMs: {
        type: 'integer',
        description: 'Max milliseconds to wait for waitFor (default 10000, max 170000)',
      },
      maxOutputBytes: {
        type: 'integer',
        description: `Inline output byte budget (default ${DEFAULT_INLINE_BYTES})`,
      },
    },
    output: {
      schema: outcomeSchema(SESSION_SCHEMA),
      render: (_args, value) => renderOutcome(value as Outcome<SessionData>, renderSession),
    },
    execute: withOutcome('fastsh_session', async (args, exec) => {
      if (!rt.settings.persistent) {
        throw new ToolError(
          'E_WORKER_UNAVAILABLE',
          'fastsh_session requires persistent mode; enable the persistent setting or use fastsh_run',
          { retryable: false },
        )
      }
      const info = await rt.execInfo(exec)
      const policy = {
        mode: info.mode,
        workspaceRoot: info.workspaceRoot,
        additionalWritableRoots: info.additionalWritableRoots,
      }
      const action = args.action
      const requestArgs: Record<string, unknown> = { action }
      let transportTimeout = 45000
      if (action === 'start') {
        if (typeof args.cmd !== 'string' || args.cmd.trim() === '') {
          throw new ToolError('E_INVALID_ARGS', 'session start requires a non-empty cmd')
        }
        await enforceRisk(rt, exec, info, 'fastsh_session', [args.cmd])
        requestArgs.cmd = args.cmd
        requestArgs.cwd = guardCwd(args.cwd ?? '.', info.cwd, policy)
      } else if (action === 'read' || action === 'write' || action === 'kill') {
        if (typeof args.sessionId !== 'string' || args.sessionId.trim() === '') {
          throw new ToolError('E_INVALID_ARGS', `session ${action} requires sessionId`)
        }
        requestArgs.id = args.sessionId
        if (action === 'write') {
          if (typeof args.input !== 'string') {
            throw new ToolError('E_INVALID_ARGS', 'session write requires input')
          }
          if (info.mode === 'read-only') {
            throw new ToolError(
              'E_SANDBOX_READ_ONLY',
              'the workspace is read-only; writing to a session is not allowed',
            )
          }
          await enforceRisk(rt, exec, info, 'fastsh_session', [args.input])
          requestArgs.input = args.input
        }
      }
      if (
        args.waitFor !== undefined &&
        args.waitFor !== '' &&
        action !== 'kill' &&
        action !== 'list'
      ) {
        requestArgs.wait_for = args.waitFor
        const waitMs = Math.min(
          MAX_SESSION_WAIT_MS,
          Math.max(100, Math.floor(args.timeoutMs ?? 10000)),
        )
        requestArgs.timeout_ms = waitMs
        transportTimeout = waitMs + 20000
      } else if (args.timeoutMs !== undefined && action !== 'kill' && action !== 'list') {
        const waitMs = Math.min(MAX_SESSION_WAIT_MS, Math.max(100, Math.floor(args.timeoutMs)))
        requestArgs.timeout_ms = waitMs
        transportTimeout = waitMs + 20000
      }
      requestArgs.max_output_bytes = clampInlineBytes(args.maxOutputBytes, DEFAULT_INLINE_BYTES)
      const result = await rt.callTool(info, 'session', requestArgs, {
        timeoutMs: transportTimeout,
        signal: exec.signal,
      })
      const parsed = parseSessionText(result.text, result.isError)
      if (result.isError) {
        const message = (
          parsed.output.trim() !== '' ? parsed.output.trim() : result.text.trim()
        ).slice(0, 800)
        if (/unknown session/i.test(message)) throw new ToolError('E_NOT_FOUND', message)
        if (/failed to deserialize/i.test(message)) throw new ToolError('E_INVALID_ARGS', message)
        throw new ToolError('E_INTERNAL', `fastsh session ${action} failed: ${message}`)
      }
      const adopted =
        parsed.spill !== undefined ? rt.results.adoptSpill(info.sessionId, parsed.spill) : undefined
      let output = parsed.output
      let state = parsed.state ?? null
      if (action === 'start') {
        const startLine = /^session \S+ started \(pid \d+\)\n?/
        if (startLine.test(output)) output = output.replace(startLine, '')
        state = state ?? 'running'
      }
      const data: SessionData = {
        action,
        sessionId: parsed.sessionId ?? args.sessionId ?? null,
        pid: parsed.pid ?? null,
        state,
        exitCode: parsed.exitCode ?? null,
        output,
        durationMs: parsed.durationMs,
        waitTimedOut: parsed.waitTimedOut,
        wroteBytes: parsed.wroteBytes ?? null,
        bufferedBytes: parsed.bufferedBytes ?? null,
        sessions: parsed.sessions.map((session) => ({
          id: session.id,
          pid: session.pid ?? null,
          state: session.state,
          exitCode: session.exitCode ?? null,
          bufferedBytes: session.bufferedBytes ?? null,
        })),
        truncated: adopted?.truncated ?? false,
        resultRef: adopted?.handle ?? null,
      }
      return data
    }),
  })
}

export function createShellTools(rt: FastshRuntime): ToolDefinition[] {
  return [createRunTool(rt), createBatchTool(rt), createSessionTool(rt)]
}

// 占位导出避免未使用告警（guardPath 预留给文件工具共享）。
void guardPath
void MAX_INLINE_BYTES
