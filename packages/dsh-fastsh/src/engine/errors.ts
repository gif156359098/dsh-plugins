/** 引擎版本管理的可预期错误（与工具 Outcome 的错误码体系独立，仅用于宿主路由/UI）。 */
export type EngineErrorCode =
  | 'E_BUSY'
  | 'E_INVALID_ARGS'
  | 'E_NETWORK'
  | 'E_NO_RELEASE'
  | 'E_UNSUPPORTED_VERSION'
  | 'E_VERIFY_FAILED'
  | 'E_NOT_INSTALLED'
  | 'E_IO'
  | 'E_INTERNAL'

export class EngineError extends Error {
  readonly code: EngineErrorCode

  constructor(code: EngineErrorCode, message: string) {
    super(message)
    this.name = 'EngineError'
    this.code = code
  }
}

export function engineErrorPayload(error: unknown): { code: EngineErrorCode; message: string } {
  if (error instanceof EngineError) return { code: error.code, message: error.message }
  return {
    code: 'E_INTERNAL',
    message: error instanceof Error ? error.message : String(error),
  }
}
