/** 插件统一的结果与错误契约。 */
export type ErrorCode =
  | 'E_INVALID_ARGS'
  | 'E_PATH_OUTSIDE_WORKSPACE'
  | 'E_SYMLINK_ESCAPE'
  | 'E_SANDBOX_READ_ONLY'
  | 'E_APPROVAL_REJECTED'
  | 'E_APPROVAL_UNAVAILABLE'
  | 'E_TIMEOUT'
  | 'E_CANCELLED'
  | 'E_NOT_FOUND'
  | 'E_ETAG_CONFLICT'
  | 'E_PATCH_MISMATCH'
  | 'E_WORKER_UNAVAILABLE'
  | 'E_SHELL_PARSE_ERROR'
  | 'E_INTERNAL'

export type SandboxMode = 'read-only' | 'workspace-write' | 'danger-full-access'

/** 规范输出值只允许无损 JSON（与 DSH canonical output 校验一致）。 */
export type JsonValue =
  null | boolean | number | string | JsonValue[] | { [key: string]: JsonValue }

export interface OutcomeMeta {
  tool: string
  durationMs: number
}

export interface OutcomeError {
  code: ErrorCode
  message: string
  retryable: boolean
  details?: JsonValue
}

export type Outcome<T> =
  { ok: true; data: T; meta: OutcomeMeta } | { ok: false; error: OutcomeError }

export interface ToolErrorOptions {
  retryable?: boolean
  details?: JsonValue
}

/** 业务可预期失败的统一异常；工具边界会把它转成 Outcome。 */
export class ToolError extends Error {
  readonly code: ErrorCode
  readonly retryable: boolean
  readonly details?: JsonValue

  constructor(code: ErrorCode, message: string, options: ToolErrorOptions = {}) {
    super(message)
    this.name = 'ToolError'
    this.code = code
    this.retryable = options.retryable ?? false
    this.details = options.details
  }
}

export function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}

export function toToolError(error: unknown): ToolError {
  if (error instanceof ToolError) return error
  if (error instanceof Error && error.name === 'AbortError') {
    return new ToolError('E_CANCELLED', 'operation cancelled')
  }
  return new ToolError('E_INTERNAL', errorMessage(error))
}

export function okOutcome<T>(tool: string, data: T, durationMs: number): Outcome<T> {
  return { ok: true, data, meta: { tool, durationMs } }
}

export function failOutcome(error: unknown): Outcome<never> {
  const toolError = toToolError(error)
  return {
    ok: false,
    error: {
      code: toolError.code,
      message: toolError.message,
      retryable: toolError.retryable,
      ...(toolError.details !== undefined ? { details: toolError.details } : {}),
    },
  }
}
