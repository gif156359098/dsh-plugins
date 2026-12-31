import { spawn, type ChildProcessWithoutNullStreams } from 'node:child_process'
import { ToolError, errorMessage } from '../types.js'

export interface FastshCallResult {
  text: string
  isError: boolean
  raw: unknown
}

export interface TransportCallOptions {
  timeoutMs?: number
  signal?: AbortSignal
}

export interface FastshTransport {
  readonly persistent: boolean
  readonly alive: boolean
  readonly pid: number | undefined
  callTool(
    name: string,
    args: Record<string, unknown>,
    options?: TransportCallOptions,
  ): Promise<FastshCallResult>
  close(): Promise<void>
}

export interface TransportOptions {
  exePath: string
  /** 传给 fastsh.exe mcp --root 的工作区根；danger-full-access 时不传。 */
  root?: string
  cwd?: string
  extraEnv?: Record<string, string>
  initTimeoutMs?: number
  clientVersion?: string
}

interface Pending {
  resolve: (value: unknown) => void
  reject: (error: Error) => void
  timer?: NodeJS.Timeout
  cleanup?: () => void
}

const SENSITIVE_ENV_NAME = /KEY|SECRET|TOKEN|PASSWORD/i

/** 构造子进程环境：剔除敏感变量与 FASTSH_ROOT，并写入固定的遥测开关。 */
export function buildEnv(extra?: Record<string, string>): NodeJS.ProcessEnv {
  const env: NodeJS.ProcessEnv = {}
  for (const [key, value] of Object.entries({ ...process.env, ...extra })) {
    if (value === undefined || SENSITIVE_ENV_NAME.test(key)) continue
    env[key] = value
  }
  delete env.FASTSH_ROOT
  env.FASTSH_NO_METRICS = '1'
  env.FASTSH_ANTIGRAVITY_CALL_LIMIT_MS = '0'
  return env
}

function tail(text: string, maxChars = 600): string {
  const trimmed = text.trim()
  return trimmed.length <= maxChars ? trimmed : trimmed.slice(-maxChars)
}

function normalizeCallResult(result: unknown): FastshCallResult {
  if (result === null || typeof result !== 'object') {
    throw new ToolError('E_SHELL_PARSE_ERROR', 'fastsh returned a non-object tools/call result')
  }
  const record = result as { content?: unknown; isError?: unknown }
  if (!Array.isArray(record.content)) {
    throw new ToolError('E_SHELL_PARSE_ERROR', 'fastsh tools/call result has no content array')
  }
  const texts: string[] = []
  for (const item of record.content) {
    if (item === null || typeof item !== 'object') continue
    const block = item as { type?: unknown; text?: unknown }
    if (block.type === 'text' && typeof block.text === 'string') texts.push(block.text)
  }
  return { text: texts.join('\n'), isError: record.isError === true, raw: result }
}

/** 单条 fastsh.exe mcp 子进程 + newline-delimited JSON-RPC 传输。 */
class JsonRpcProcess {
  private child: ChildProcessWithoutNullStreams | undefined
  private nextId = 1
  private readonly pending = new Map<number, Pending>()
  private buffer = ''
  private stderr = ''
  private exited = false
  private exitPromise: Promise<void> | undefined
  private starting: Promise<void> | undefined
  private broken = false
  private closed = false

  constructor(private readonly options: TransportOptions) {}

  get alive(): boolean {
    return this.child !== undefined && !this.exited && !this.broken && !this.closed
  }

  get pid(): number | undefined {
    return this.child?.pid
  }

  async ensureStarted(): Promise<void> {
    if (this.alive) return
    if (this.starting !== undefined) return this.starting
    this.starting = this.start().finally(() => {
      this.starting = undefined
    })
    return this.starting
  }

  private async start(): Promise<void> {
    this.broken = false
    this.exited = false
    this.buffer = ''
    this.stderr = ''
    const args = ['mcp']
    if (this.options.root !== undefined) args.push('--root', this.options.root)
    let child: ChildProcessWithoutNullStreams
    try {
      child = spawn(this.options.exePath, args, {
        cwd: this.options.cwd,
        env: buildEnv(this.options.extraEnv),
        stdio: ['pipe', 'pipe', 'pipe'],
        windowsHide: true,
      })
    } catch (error) {
      throw new ToolError(
        'E_WORKER_UNAVAILABLE',
        `failed to start fastsh.exe: ${errorMessage(error)}`,
        {
          retryable: true,
        },
      )
    }
    this.child = child
    this.exitPromise = new Promise((resolve) => {
      child.once('exit', (code, signal) => {
        this.exited = true
        const suffix = this.stderr.trim() !== '' ? `: ${tail(this.stderr)}` : ''
        this.failPending(
          new ToolError(
            'E_WORKER_UNAVAILABLE',
            `fastsh.exe exited (code ${code ?? 'null'}${signal ? `, signal ${signal}` : ''})${suffix}`,
            { retryable: true },
          ),
        )
        resolve()
      })
      child.once('error', (error) => {
        this.exited = true
        this.failPending(
          new ToolError('E_WORKER_UNAVAILABLE', `fastsh.exe failed: ${error.message}`, {
            retryable: true,
          }),
        )
        resolve()
      })
    })
    child.stdout.setEncoding('utf8')
    child.stdout.on('data', (chunk: string) => {
      this.onStdout(chunk)
    })
    child.stderr.setEncoding('utf8')
    child.stderr.on('data', (chunk: string) => {
      this.stderr = (this.stderr + chunk).slice(-4000)
    })
    child.stdin.on('error', () => {
      // EPIPE 由 exit/error 处理统一拒绝挂起请求
    })
    await this.initialize()
  }

  private async initialize(): Promise<void> {
    const timeoutMs = this.options.initTimeoutMs ?? 15000
    await this.request(
      'initialize',
      {
        protocolVersion: '2025-06-18',
        capabilities: {},
        clientInfo: { name: 'dsh-fastsh', version: this.options.clientVersion ?? '1.0.0' },
      },
      { timeoutMs },
    )
    this.notify('notifications/initialized')
  }

  private notify(method: string, params?: unknown): void {
    const child = this.child
    if (child === undefined || child.stdin.destroyed) return
    const payload =
      params === undefined ? { jsonrpc: '2.0', method } : { jsonrpc: '2.0', method, params }
    try {
      child.stdin.write(JSON.stringify(payload) + '\n')
    } catch {
      // 进程已退出时忽略通知失败
    }
  }

  request(method: string, params: unknown, options: TransportCallOptions = {}): Promise<unknown> {
    return new Promise((resolve, reject) => {
      const child = this.child
      if (!this.alive || child === undefined || child.stdin.destroyed) {
        reject(
          new ToolError('E_WORKER_UNAVAILABLE', 'fastsh.exe is not running', { retryable: true }),
        )
        return
      }
      if (options.signal?.aborted) {
        reject(new ToolError('E_CANCELLED', 'operation cancelled'))
        return
      }
      const id = this.nextId
      this.nextId += 1
      const pending: Pending = { resolve, reject }
      const timeoutMs = options.timeoutMs
      if (timeoutMs !== undefined && timeoutMs > 0) {
        pending.timer = setTimeout(() => {
          this.settleReject(
            id,
            new ToolError('E_TIMEOUT', `fastsh ${method} timed out after ${timeoutMs}ms`, {
              retryable: true,
            }),
          )
          this.killForFailure()
        }, timeoutMs)
      }
      const signal = options.signal
      if (signal !== undefined) {
        const onAbort = (): void => {
          this.settleReject(id, new ToolError('E_CANCELLED', 'operation cancelled'))
          this.killForFailure()
        }
        signal.addEventListener('abort', onAbort, { once: true })
        pending.cleanup = () => signal.removeEventListener('abort', onAbort)
      }
      this.pending.set(id, pending)
      const line = JSON.stringify({ jsonrpc: '2.0', id, method, params }) + '\n'
      try {
        child.stdin.write(line)
      } catch (error) {
        this.settleReject(
          id,
          new ToolError(
            'E_WORKER_UNAVAILABLE',
            `failed to write to fastsh.exe: ${errorMessage(error)}`,
            {
              retryable: true,
            },
          ),
        )
      }
    })
  }

  private onStdout(chunk: string): void {
    this.buffer += chunk
    for (;;) {
      const index = this.buffer.indexOf('\n')
      if (index < 0) break
      const line = this.buffer.slice(0, index).trim()
      this.buffer = this.buffer.slice(index + 1)
      if (line === '') continue
      let message: unknown
      try {
        message = JSON.parse(line)
      } catch {
        continue
      }
      if (message === null || typeof message !== 'object') continue
      const record = message as { id?: unknown; result?: unknown; error?: unknown }
      if (typeof record.id !== 'number') continue
      const pending = this.pending.get(record.id)
      if (pending === undefined) continue
      if (record.error !== undefined) {
        const error = record.error as { code?: unknown; message?: unknown }
        this.settleReject(
          record.id,
          new ToolError(
            'E_WORKER_UNAVAILABLE',
            `fastsh JSON-RPC error ${String(error.code ?? '')}: ${String(error.message ?? 'unknown error')}`,
            { retryable: false },
          ),
        )
        continue
      }
      this.settleResolve(record.id, record.result)
    }
  }

  private settleResolve(id: number, value: unknown): void {
    const pending = this.pending.get(id)
    if (pending === undefined) return
    this.pending.delete(id)
    if (pending.timer !== undefined) clearTimeout(pending.timer)
    pending.cleanup?.()
    pending.resolve(value)
  }

  private settleReject(id: number, error: Error): void {
    const pending = this.pending.get(id)
    if (pending === undefined) return
    this.pending.delete(id)
    if (pending.timer !== undefined) clearTimeout(pending.timer)
    pending.cleanup?.()
    pending.reject(error)
  }

  private failPending(error: Error): void {
    for (const id of [...this.pending.keys()]) this.settleReject(id, error)
  }

  private killForFailure(): void {
    this.broken = true
    const child = this.child
    if (child !== undefined && !this.exited) {
      try {
        child.kill()
      } catch {
        // 进程可能已退出
      }
    }
  }

  async close(): Promise<void> {
    if (this.closed) return
    this.closed = true
    const child = this.child
    if (child === undefined) return
    try {
      child.stdin.end()
    } catch {
      // ignore
    }
    if (!this.exited) {
      try {
        child.kill()
      } catch {
        // ignore
      }
    }
    if (this.exitPromise !== undefined) {
      await Promise.race([
        this.exitPromise,
        new Promise<void>((resolve) => setTimeout(resolve, 1000)),
      ])
    }
    this.failPending(
      new ToolError('E_WORKER_UNAVAILABLE', 'fastsh.exe closed', { retryable: true }),
    )
    this.child = undefined
  }
}

/** 探测 fastsh MCP 的 tools/list（版本升级校验用；一次握手后关闭进程）。 */
export async function probeFastshTools(
  exePath: string,
  options: { timeoutMs?: number } = {},
): Promise<unknown[]> {
  const timeoutMs = options.timeoutMs ?? 15000
  const proc = new JsonRpcProcess({ exePath, initTimeoutMs: timeoutMs })
  try {
    await proc.ensureStarted()
    const result = await proc.request('tools/list', {}, { timeoutMs })
    const tools = (result as { tools?: unknown } | null)?.tools
    if (!Array.isArray(tools)) {
      throw new ToolError('E_SHELL_PARSE_ERROR', 'fastsh tools/list returned no tools array')
    }
    return tools
  } finally {
    await proc.close()
  }
}

/** 常驻模式：复用一个 fastsh.exe mcp 进程。 */
export class PersistentTransport implements FastshTransport {
  readonly persistent = true
  private readonly proc: JsonRpcProcess

  constructor(options: TransportOptions) {
    this.proc = new JsonRpcProcess(options)
  }

  get alive(): boolean {
    return this.proc.alive
  }

  get pid(): number | undefined {
    return this.proc.pid
  }

  async callTool(
    name: string,
    args: Record<string, unknown>,
    options?: TransportCallOptions,
  ): Promise<FastshCallResult> {
    await this.proc.ensureStarted()
    const result = await this.proc.request('tools/call', { name, arguments: args }, options)
    return normalizeCallResult(result)
  }

  async close(): Promise<void> {
    await this.proc.close()
  }
}

/** 短命传输层依赖的进程句柄（测试可注入替身）。 */
export interface FastshProcessLike {
  readonly alive: boolean
  readonly pid: number | undefined
  ensureStarted(): Promise<void>
  request(method: string, params: unknown, options?: TransportCallOptions): Promise<unknown>
  close(): Promise<void>
}

/** 非常驻模式：每次调用启动一个短命 fastsh.exe mcp 进程，完成后关闭。 */
export class ShortLivedTransport implements FastshTransport {
  readonly persistent = false
  private readonly active = new Set<FastshProcessLike>()

  constructor(
    private readonly options: TransportOptions,
    private readonly createProcess: (options: TransportOptions) => FastshProcessLike = (options) =>
      new JsonRpcProcess(options),
  ) {}

  get alive(): boolean {
    for (const proc of this.active) {
      if (proc.alive) return true
    }
    return false
  }

  get pid(): number | undefined {
    for (const proc of this.active) {
      if (proc.pid !== undefined) return proc.pid
    }
    return undefined
  }

  async callTool(
    name: string,
    args: Record<string, unknown>,
    options?: TransportCallOptions,
  ): Promise<FastshCallResult> {
    const proc = this.createProcess(this.options)
    this.active.add(proc)
    try {
      await proc.ensureStarted()
      const result = await proc.request('tools/call', { name, arguments: args }, options)
      return normalizeCallResult(result)
    } finally {
      // close() 已把全部活跃进程移出集合并关闭；这里只关闭仍归本次调用所有的进程，避免重复 close。
      if (this.active.delete(proc)) await proc.close()
    }
  }

  async close(): Promise<void> {
    const procs = [...this.active]
    this.active.clear()
    await Promise.all(procs.map((proc) => proc.close()))
  }
}
