import type { Context } from '@deepseek-ai/cordis'
import type { ToolRunContext } from '@deepseek-ai/dsh-tools'
import { MAX_TIMEOUT_MS, MIN_TIMEOUT_MS, type ResolvedSettings } from './config.js'
import { EngineManager, type EngineManagerOptions } from './engine/manager.js'
import { WorkerPool } from './fastsh/pool.js'
import { checkFastshVersion, probeFastshVersion } from './fastsh/resolve.js'
import type { FastshWorker } from './fastsh/worker.js'
import type { FastshCallResult, TransportCallOptions } from './fastsh/transport.js'
import { ResultStore } from './result-store.js'
import { ToolError, type SandboxMode } from './types.js'

export interface ExecInfo {
  sessionId: string
  cwd: string
  workspaceRoot: string
  mode: SandboxMode
  additionalWritableRoots: string[]
}

interface SandboxPolicyService {
  resolve(input: { session?: unknown; mode?: string; parent?: unknown }): unknown
}

interface ApprovalService {
  request(input: {
    agent: unknown
    toolName: string
    callId?: string
    reason?: string
    displayReason?: string
    signal?: AbortSignal
  }): Promise<'allowed-once' | 'rejected' | 'cancelled' | 'unavailable'>
}

interface WorkingDirectoryService {
  get(session: unknown): string
}

interface AgentLike {
  id?: string
  session?: { id?: string; header?: { cwd?: string } }
}

interface ResolvedPolicy {
  mode?: SandboxMode
  workspaceRoot?: string
  additionalWritableRoots?: string[]
}

function serviceOf<T>(ctx: Context, name: string): T | undefined {
  try {
    const getter = (ctx as unknown as { get?: (key: string) => unknown }).get
    if (typeof getter !== 'function') return undefined
    const value = getter.call(ctx, name)
    return value === null || value === undefined ? undefined : (value as T)
  } catch {
    return undefined
  }
}

function normalizeMode(mode: unknown): SandboxMode {
  // fail-closed：只有显式声明可写模式才放行；缺失或未知值一律按只读处理。
  return mode === 'workspace-write' || mode === 'danger-full-access' ? mode : 'read-only'
}

export function clampTimeout(value: number | undefined, fallback: number): number {
  const raw =
    typeof value === 'number' && Number.isFinite(value) && value > 0 ? Math.floor(value) : fallback
  return Math.min(MAX_TIMEOUT_MS, Math.max(MIN_TIMEOUT_MS, raw))
}

/** 插件运行期：解析执行上下文、管理 worker 池、审批与结果存储。 */
export class FastshRuntime {
  readonly results: ResultStore
  readonly engine: EngineManager
  private readonly pool: WorkerPool
  private readonly versionCache = new Map<string, string>()
  private healthCache: { at: number; ok: boolean } | undefined
  private healthInFlight: Promise<boolean> | undefined
  private readonly policyWarnings = new Set<string>()
  private disposed = false

  constructor(
    private readonly ctx: Context,
    private readonly getSettings: () => ResolvedSettings,
    engineOptions: Partial<EngineManagerOptions> = {},
  ) {
    this.results = new ResultStore()
    this.pool = new WorkerPool({
      resolveExe: () => this.resolveExe(),
      persistent: () => this.getSettings().persistent,
      version: () => this.currentVersion,
    })
    this.engine = new EngineManager({
      getConfiguredPath: () => this.getSettings().fastshPath,
      onBeforeSwitch: () => this.drainWorkers(),
      ...engineOptions,
    })
  }

  /** 版本切换前关闭并等待所有常驻 worker 退出，并清空版本缓存（池保持可用）。 */
  async drainWorkers(): Promise<void> {
    await this.pool.drain()
    this.versionCache.clear()
    this.healthCache = undefined
    this.currentVersion = undefined
  }

  private currentVersion: string | undefined

  get settings(): ResolvedSettings {
    return this.getSettings()
  }

  /** 解析 fastsh.exe 并校验版本（>= 2.0.1 < 3.0.0）；结果按路径缓存。 */
  async resolveExe(): Promise<string> {
    const settings = this.getSettings()
    const exePath = this.engine.resolveExecutable(settings.fastshPath).path
    if (exePath === undefined) {
      throw new ToolError(
        'E_WORKER_UNAVAILABLE',
        'fastsh.exe was not found; the bundled binary is missing and no fastshPath / DSH_FASTSH_PATH / PATH candidate exists',
        { retryable: false },
      )
    }
    const cached = this.versionCache.get(exePath)
    if (cached !== undefined) {
      this.currentVersion = cached
      return exePath
    }
    let output: string
    try {
      output = await probeFastshVersion(exePath)
    } catch (error) {
      if (error instanceof ToolError) throw error
      throw new ToolError(
        'E_WORKER_UNAVAILABLE',
        `failed to probe fastsh version: ${String(error)}`,
        { retryable: true },
      )
    }
    const check = checkFastshVersion(output)
    if (!check.ok) {
      throw new ToolError('E_WORKER_UNAVAILABLE', check.message, { retryable: false })
    }
    this.versionCache.set(exePath, output)
    this.currentVersion = output
    return exePath
  }

  /**
   * 健康检查（供官方工具替换门控用）：解析并校验 fastsh.exe 存在且版本兼容。
   * 结果短暂缓存并合并并发探测，避免每次 prompt 组装/agent 步骤都拉起 --version。
   */
  async isHealthy(): Promise<boolean> {
    if (this.disposed) return false
    const now = Date.now()
    if (this.healthCache !== undefined && now - this.healthCache.at < 5000) {
      return this.healthCache.ok
    }
    if (this.healthInFlight !== undefined) return this.healthInFlight
    const probe = (async (): Promise<boolean> => {
      try {
        await this.resolveExe()
        return true
      } catch {
        return false
      }
    })()
    this.healthInFlight = probe
    try {
      const ok = await probe
      if (!this.disposed) this.healthCache = { at: Date.now(), ok }
      return ok
    } finally {
      if (this.healthInFlight === probe) this.healthInFlight = undefined
    }
  }

  private warnPolicyFallback(sessionId: string, reason: string): void {
    if (this.policyWarnings.has(sessionId)) return
    this.policyWarnings.add(sessionId)
    const message = `[dsh-fastsh] sandbox policy unavailable or invalid (${reason}); failing closed to read-only for session ${sessionId}`
    const logger = (this.ctx as unknown as { logger?: { warn(message: string): void } }).logger
    if (typeof logger?.warn === 'function') logger.warn(message)
    else console.warn(message)
  }

  async execInfo(exec: ToolRunContext): Promise<ExecInfo> {
    const agent = (exec as unknown as { agent?: AgentLike }).agent
    const session = agent?.session
    const sessionId = agent?.id ?? session?.id ?? exec.rootCallId ?? 'default'
    let cwd = session?.header?.cwd
    if (cwd === undefined || cwd === '') {
      const workingDirectory = serviceOf<WorkingDirectoryService>(this.ctx, 'workingDirectory')
      if (workingDirectory !== undefined && session !== undefined) {
        try {
          cwd = workingDirectory.get(session)
        } catch {
          cwd = undefined
        }
      }
    }
    if (cwd === undefined || cwd === '') cwd = process.cwd()
    const sandboxPolicy = serviceOf<SandboxPolicyService>(this.ctx, 'sandboxPolicy')
    let resolved: ResolvedPolicy | undefined
    let fallbackReason: string | undefined
    if (sandboxPolicy === undefined) {
      fallbackReason = 'sandboxPolicy service is unavailable'
    } else {
      try {
        const value = await Promise.resolve(sandboxPolicy.resolve({ session }))
        if (value !== null && typeof value === 'object') {
          resolved = value as ResolvedPolicy
          if (
            resolved.mode !== 'read-only' &&
            resolved.mode !== 'workspace-write' &&
            resolved.mode !== 'danger-full-access'
          ) {
            fallbackReason = 'sandboxPolicy.resolve() returned no valid mode'
          }
        } else {
          fallbackReason = 'sandboxPolicy.resolve() returned no policy'
        }
      } catch (error) {
        fallbackReason = `sandboxPolicy.resolve() failed: ${error instanceof Error ? error.message : String(error)}`
      }
    }
    if (fallbackReason !== undefined) this.warnPolicyFallback(sessionId, fallbackReason)
    const mode = normalizeMode(resolved?.mode)
    const workspaceRoot =
      typeof resolved?.workspaceRoot === 'string' && resolved.workspaceRoot !== ''
        ? resolved.workspaceRoot
        : cwd
    const additionalWritableRoots =
      resolved !== undefined && Array.isArray(resolved.additionalWritableRoots)
        ? resolved.additionalWritableRoots.filter(
            (entry): entry is string => typeof entry === 'string' && entry !== '',
          )
        : []
    return { sessionId, cwd, workspaceRoot, mode, additionalWritableRoots }
  }

  async workerFor(info: ExecInfo): Promise<FastshWorker> {
    if (this.disposed) {
      throw new ToolError('E_WORKER_UNAVAILABLE', 'dsh-fastsh runtime has been disposed', {
        retryable: true,
      })
    }
    return this.pool.acquire({
      workspaceRoot: info.workspaceRoot,
      mode: info.mode,
      additionalWritableRoots: info.additionalWritableRoots,
    })
  }

  async callTool(
    info: ExecInfo,
    name: string,
    args: Record<string, unknown>,
    options?: TransportCallOptions,
  ): Promise<FastshCallResult> {
    const worker = await this.workerFor(info)
    return worker.callTool(name, args, options)
  }

  /** 高危操作审批（fail-closed）：只接受 allowed-once。 */
  async approve(exec: ToolRunContext, toolName: string, reason: string): Promise<void> {
    const agent = (exec as unknown as { agent?: unknown }).agent
    if (agent === undefined) {
      throw new ToolError(
        'E_APPROVAL_UNAVAILABLE',
        `approval is required for this high-risk operation (${reason}), but no agent is attached to the call`,
      )
    }
    const approval = serviceOf<ApprovalService>(this.ctx, 'approval')
    if (approval === undefined || typeof approval.request !== 'function') {
      throw new ToolError(
        'E_APPROVAL_UNAVAILABLE',
        `approval is required for this high-risk operation (${reason}), but the approval service is unavailable`,
      )
    }
    let decision: 'allowed-once' | 'rejected' | 'cancelled' | 'unavailable'
    try {
      decision = await approval.request({
        agent,
        toolName,
        callId: exec.callId,
        reason,
        displayReason: `High-risk command requires approval: ${reason}`,
        signal: exec.signal,
      })
    } catch (error) {
      if (exec.signal?.aborted) throw new ToolError('E_CANCELLED', 'operation cancelled')
      throw new ToolError(
        'E_APPROVAL_UNAVAILABLE',
        `approval request failed: ${error instanceof Error ? error.message : String(error)}`,
      )
    }
    if (decision === 'allowed-once') return
    if (decision === 'rejected') {
      throw new ToolError(
        'E_APPROVAL_REJECTED',
        `the user rejected this high-risk operation (${reason})`,
      )
    }
    if (decision === 'cancelled') throw new ToolError('E_CANCELLED', 'operation cancelled')
    throw new ToolError(
      'E_APPROVAL_UNAVAILABLE',
      `approval is unavailable for this high-risk operation (${reason})`,
    )
  }

  async close(): Promise<void> {
    if (this.disposed) return
    this.disposed = true
    this.policyWarnings.clear()
    this.healthCache = undefined
    await this.pool.closeAll()
    this.results.dispose()
  }
}
