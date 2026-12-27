import { createHash } from 'node:crypto'
import { realpathSync } from 'node:fs'
import path from 'node:path'
import { ToolError, type SandboxMode } from '../types.js'
import { FastshWorker, type WorkerOptions } from './worker.js'

export interface WorkerKeyParts {
  workspaceRoot: string
  mode: SandboxMode
  additionalWritableRoots?: readonly string[]
}

export interface WorkerPoolOptions {
  resolveExe: () => Promise<string>
  persistent: () => boolean
  version?: () => string | undefined
  /** 测试注入点：默认创建真实 FastshWorker。 */
  createWorker?: (options: WorkerOptions) => FastshWorker
}

function canonicalRoot(root: string): string {
  const resolved = path.resolve(root)
  try {
    return realpathSync.native(resolved)
  } catch {
    return resolved
  }
}

/** 按 (canonicalWorkspaceRoot | sandboxMode | extraWritableDirsHash) 隔离的 worker 池。 */
export class WorkerPool {
  private readonly workers = new Map<string, FastshWorker>()
  private closed = false

  constructor(private readonly options: WorkerPoolOptions) {}

  static keyOf(parts: WorkerKeyParts): string {
    const root = canonicalRoot(parts.workspaceRoot)
    const roots = (parts.additionalWritableRoots ?? [])
      .map((entry) => canonicalRoot(entry).toLowerCase())
      .sort()
      .join('|')
    const rootsHash = createHash('sha256').update(roots).digest('hex').slice(0, 16)
    return `${root.toLowerCase()}|${parts.mode}|${rootsHash}`
  }

  async acquire(parts: WorkerKeyParts): Promise<FastshWorker> {
    if (this.closed) {
      throw new ToolError('E_WORKER_UNAVAILABLE', 'dsh-fastsh runtime has been disposed', {
        retryable: true,
      })
    }
    const key = WorkerPool.keyOf(parts)
    const persistent = this.options.persistent()
    const existing = this.workers.get(key)
    if (existing !== undefined && existing.persistent === persistent) return existing
    if (existing !== undefined) {
      this.workers.delete(key)
      await existing.close()
    }
    const exePath = await this.options.resolveExe()
    const root =
      parts.mode === 'danger-full-access' ? undefined : canonicalRoot(parts.workspaceRoot)
    const version = this.options.version?.()
    const workerOptions: WorkerOptions = {
      exePath,
      ...(root !== undefined ? { root } : {}),
      persistent,
      ...(version !== undefined ? { version } : {}),
    }
    const worker = this.options.createWorker?.(workerOptions) ?? new FastshWorker(workerOptions)
    this.workers.set(key, worker)
    return worker
  }

  /** 关闭并等待所有常驻 worker 退出，但保持池可用（版本切换/回退时使用）。 */
  async drain(): Promise<void> {
    const workers = [...this.workers.values()]
    this.workers.clear()
    await Promise.allSettled(workers.map((worker) => worker.close()))
  }

  async closeAll(): Promise<void> {
    this.closed = true
    await this.drain()
  }
}
