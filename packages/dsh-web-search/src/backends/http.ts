import { BackendError, errorMessage } from './errors.js'

export interface RequestOptions {
  timeoutMs: number
  signal?: AbortSignal
  fetchImpl?: typeof fetch
}

export interface HttpResponse {
  status: number
  ok: boolean
  headers: Headers
  text: string
  contentType: string
  url: string
}

/** Run fetch with a per-request timeout and external cancellation, mapping failures to BackendError. */
export async function request(
  url: string,
  init: RequestInit,
  options: RequestOptions,
): Promise<HttpResponse> {
  const controller = new AbortController()
  let timedOut = false
  const onExternalAbort = (): void => controller.abort()
  if (options.signal !== undefined) {
    if (options.signal.aborted) throw new BackendError('Request aborted', 'aborted')
    options.signal.addEventListener('abort', onExternalAbort, { once: true })
  }
  const timer = setTimeout(
    () => {
      timedOut = true
      controller.abort()
    },
    Math.max(1, options.timeoutMs),
  )
  const fetchImpl = options.fetchImpl ?? fetch
  try {
    const response = await fetchImpl(url, { ...init, signal: controller.signal })
    const text = await response.text()
    return {
      status: response.status,
      ok: response.ok,
      headers: response.headers,
      text,
      contentType: response.headers.get('content-type') ?? '',
      url: response.url || url,
    }
  } catch (error) {
    if (options.signal?.aborted)
      throw new BackendError('Request aborted', 'aborted', { cause: error })
    if (timedOut)
      throw new BackendError(`Request timed out after ${String(options.timeoutMs)}ms`, 'timeout', {
        cause: error,
      })
    throw new BackendError(`Network error: ${errorMessage(error)}`, 'network', { cause: error })
  } finally {
    clearTimeout(timer)
    options.signal?.removeEventListener('abort', onExternalAbort)
  }
}

export function parseRetryAfter(value: string | null): number | undefined {
  if (value === null || value.trim() === '') return undefined
  const seconds = Number(value)
  if (Number.isFinite(seconds) && seconds >= 0) return Math.round(seconds * 1000)
  const at = Date.parse(value)
  if (Number.isFinite(at)) return Math.max(0, at - Date.now())
  return undefined
}

function bodyMessage(text: string): string {
  if (text.trim() === '') return ''
  try {
    const parsed: unknown = JSON.parse(text)
    if (parsed !== null && typeof parsed === 'object') {
      const obj = parsed as Record<string, unknown>
      for (const key of ['error', 'message', 'detail', 'error_message']) {
        const value = obj[key]
        if (typeof value === 'string' && value.trim() !== '') return value.trim()
        if (value !== null && typeof value === 'object') {
          const inner = (value as Record<string, unknown>).message
          if (typeof inner === 'string' && inner.trim() !== '') return inner.trim()
        }
      }
      if (Array.isArray(obj.errors) && obj.errors.length > 0)
        return JSON.stringify(obj.errors).slice(0, 300)
    }
  } catch {
    // 非 JSON 错误体：回退到原始文本
  }
  return text.trim()
}

const QUOTA_HINTS =
  /quota|credit|balance|insufficient|limit exceeded|plan limit|usage limit|billing|payment/i

/** Map an HTTP failure response to a classified BackendError. */
export function statusError(res: HttpResponse, provider: string): BackendError {
  const detail = bodyMessage(res.text).slice(0, 300)
  const suffix = detail === '' ? '' : `: ${detail}`
  const message = `${provider} HTTP ${String(res.status)}${suffix}`
  const retryAfterMs = parseRetryAfter(res.headers.get('retry-after'))
  if (res.status === 401) return new BackendError(message, 'auth', { status: res.status })
  if (res.status === 402) return new BackendError(message, 'quota', { status: res.status })
  if (res.status === 403) {
    const code = QUOTA_HINTS.test(res.text) ? 'quota' : 'auth'
    return new BackendError(message, code, { status: res.status })
  }
  if (res.status === 429) {
    const code = QUOTA_HINTS.test(res.text) && retryAfterMs === undefined ? 'quota' : 'rate_limit'
    return new BackendError(message, code, { status: res.status, retryAfterMs })
  }
  if (res.status === 432 || res.status === 433) {
    return new BackendError(message, 'quota', { status: res.status })
  }
  if (res.status >= 500) return new BackendError(message, 'server', { status: res.status })
  return new BackendError(message, 'bad_request', { status: res.status })
}

export function ensureOk(res: HttpResponse, provider: string): void {
  if (!res.ok) throw statusError(res, provider)
}

export function parseJson(res: HttpResponse, provider: string): unknown {
  try {
    return JSON.parse(res.text)
  } catch (error) {
    throw new BackendError(
      `${provider} returned invalid JSON (HTTP ${String(res.status)})`,
      'invalid_response',
      { status: res.status, cause: error },
    )
  }
}

export async function requestJson(
  url: string,
  init: RequestInit,
  options: RequestOptions,
  provider: string,
): Promise<unknown> {
  const res = await request(url, init, options)
  ensureOk(res, provider)
  return parseJson(res, provider)
}

export function asRecord(value: unknown): Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {}
}

export function asArray(value: unknown): unknown[] {
  return Array.isArray(value) ? value : []
}

export function textOf(value: unknown): string {
  return typeof value === 'string' ? value : ''
}

export function numberOrUndefined(value: unknown): number | undefined {
  return typeof value === 'number' && Number.isFinite(value) ? value : undefined
}
