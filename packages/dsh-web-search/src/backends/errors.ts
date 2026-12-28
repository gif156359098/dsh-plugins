export type BackendErrorCode =
  | 'auth'
  | 'quota'
  | 'rate_limit'
  | 'server'
  | 'network'
  | 'timeout'
  | 'bad_request'
  | 'target'
  | 'invalid_response'
  | 'aborted'

export interface BackendErrorOptions {
  status?: number
  retryAfterMs?: number
  cause?: unknown
}

/** A classified provider failure: the router uses the code to decide failover and cooldown. */
export class BackendError extends Error {
  readonly code: BackendErrorCode
  readonly status?: number
  readonly retryAfterMs?: number

  constructor(message: string, code: BackendErrorCode, options: BackendErrorOptions = {}) {
    super(message, options.cause === undefined ? undefined : { cause: options.cause })
    this.name = 'BackendError'
    this.code = code
    this.status = options.status
    this.retryAfterMs = options.retryAfterMs
  }

  /** Whether another backend may succeed after this failure. */
  get failover(): boolean {
    return this.code !== 'aborted'
  }

  /** Whether the failure says something about this backend's health (as opposed to one target page). */
  get penalize(): boolean {
    return this.code !== 'target' && this.code !== 'bad_request' && this.code !== 'aborted'
  }
}

export function errorMessage(error: unknown): string {
  if (error instanceof Error) return error.message
  if (typeof error === 'string') return error
  try {
    return JSON.stringify(error)
  } catch {
    return String(error)
  }
}
