import type { ValueSchemaSpec } from '@deepseek-ai/dsh-tools'
import type { ToolRunContext } from '@deepseek-ai/dsh-tools'
import { parseRunText, type ParsedRun } from '../fastsh/parse.js'
import type { FastshRuntime, ExecInfo } from '../runtime.js'
import { classifyCommands } from '../risk.js'
import { ToolError, failOutcome, okOutcome, type Outcome } from '../types.js'

export const DEFAULT_INLINE_BYTES = 16384
export const MAX_INLINE_BYTES = 1024 * 1024
export const MAX_SESSION_WAIT_MS = 170000

/** 标记参数必填并保留字面量类型。 */
export function required<T extends ValueSchemaSpec>(spec: T): T & { required: true } {
  return { ...spec, required: true }
}

export type ToolHandler<A, D> = (args: A, exec: ToolRunContext) => Promise<Outcome<D>>

/** 把业务异常统一收敛成 Outcome，并记录耗时。 */
export function withOutcome<A, D>(
  tool: string,
  handler: (args: A, exec: ToolRunContext) => Promise<D>,
): ToolHandler<A, D> {
  return async (args: A, exec: ToolRunContext): Promise<Outcome<D>> => {
    const started = Date.now()
    try {
      const data = await handler(args, exec)
      return okOutcome(tool, data, Date.now() - started)
    } catch (error) {
      return failOutcome(error)
    }
  }
}

/** POSIX 单引号转义（FastSH shell 支持 'it'\''s'）。 */
export function shellQuote(value: string): string {
  return `'${value.replace(/'/g, "'\\''")}'`
}

export function clampInlineBytes(value: number | undefined, fallback: number): number {
  if (typeof value !== 'number' || !Number.isFinite(value) || value < 0) return fallback
  return Math.min(MAX_INLINE_BYTES, Math.floor(value))
}

/** 在 read-only 模式下拦截写操作；高危命令强制走审批（fail-closed）。 */
export async function enforceRisk(
  rt: FastshRuntime,
  exec: ToolRunContext,
  info: ExecInfo,
  toolName: string,
  commands: readonly string[],
): Promise<void> {
  const risk = classifyCommands(commands)
  if (risk.level === 'read') return
  if (info.mode === 'read-only') {
    throw new ToolError(
      'E_SANDBOX_READ_ONLY',
      `the workspace is read-only; command rejected (${risk.reason})`,
    )
  }
  if (risk.level === 'high') {
    await rt.approve(exec, toolName, risk.reason)
  }
}

/** 通过 FastSH run 执行一条只读内置命令（文件工具用），不做溢写。 */
export async function runFastshBuiltin(
  rt: FastshRuntime,
  info: ExecInfo,
  cmd: string,
  options: { cwd?: string; timeoutMs?: number; signal?: AbortSignal } = {},
): Promise<ParsedRun> {
  const timeoutMs = options.timeoutMs ?? 30000
  const result = await rt.callTool(
    info,
    'run',
    {
      cmd,
      cwd: options.cwd ?? info.cwd,
      timeout_ms: timeoutMs,
      max_output_bytes: 0,
    },
    {
      timeoutMs: timeoutMs + 15000,
      ...(options.signal !== undefined ? { signal: options.signal } : {}),
    },
  )
  const parsed = parseRunText(result.text, result.isError)
  if (parsed.timedOut) {
    throw new ToolError('E_TIMEOUT', `fastsh command timed out after ${timeoutMs}ms`, {
      retryable: true,
      details: { stdout: parsed.stdout, stderr: parsed.stderr },
    })
  }
  return parsed
}
