// 扫描调度（spec §7.2，B′ 自读路径）：文件系统发现 → 变更令牌判脏 → 自读抽取 → 落索引。
// 单飞、可取消、每 N 个会话让出事件循环（zstd 解码是同步 native，必须显式 yield）。
import { headerFingerprint, type FailReason, type SessionEntry } from '../model'
import type { IndexStore } from '../index-store'
import { extract } from './extract'
import {
  changeTokenOf,
  discoverSessions,
  readHeaderOnly,
  readSessionLog,
  type SessionFile,
} from './session-files'

const DEFAULT_RECENT_WINDOW_MS = 48 * 3600 * 1000

export interface ScanProgress {
  phase: 'idle' | 'scanning' | 'done'
  scope: 'today' | 'all'
  indexed: number
  skipped: number
  failed: number
  pending: number
  total: number
  unknownGenerations: number
  degraded: boolean
}

export interface ScanJobDeps {
  /** 会话根目录：<DSH_HOME>/sessions */
  root: string
  store: IndexStore
  now?: () => number
  recentWindowMs?: number
  yieldEvery?: number
  onProgress?: (p: ScanProgress) => void
  /**
   * live 会话当前最后 seq（由 index.ts 注入 ctx.sessions）。缺席或非 live 时返回 null，
   * 一致性重试随之失效——但不影响正确性，只是少一层「读取期间被追加」的保护（spec §7.3）。
   */
  lastSeqOf?: (id: string) => number | null
}

function yieldLoop(): Promise<void> {
  return new Promise((resolve) => setImmediate(resolve))
}

export class ScanJob {
  private readonly deps: ScanJobDeps
  private readonly now: () => number
  private readonly recentWindowMs: number
  private readonly yieldEvery: number
  private readonly dirty = new Set<string>()
  private running: Promise<void> | null = null
  private stopped = false
  private indexed = 0
  private skipped = 0
  private failedCount = 0
  private state: ScanProgress = {
    phase: 'idle',
    scope: 'all',
    indexed: 0,
    skipped: 0,
    failed: 0,
    pending: 0,
    total: 0,
    unknownGenerations: 0,
    degraded: false,
  }

  constructor(deps: ScanJobDeps) {
    this.deps = deps
    this.now = deps.now ?? (() => Date.now())
    this.recentWindowMs = deps.recentWindowMs ?? DEFAULT_RECENT_WINDOW_MS
    this.yieldEvery = deps.yieldEvery ?? 5
  }

  get progress(): ScanProgress {
    return this.state
  }

  markDirty(id: string): void {
    this.dirty.add(id)
  }

  abort(): void {
    this.stopped = true
  }

  private report(patch: Partial<ScanProgress>): void {
    this.state = { ...this.state, ...patch, degraded: this.deps.store.degraded }
    this.deps.onProgress?.(this.state)
  }

  /** 单飞：同一时刻只有一个扫描在跑，并发调用复用同一个 promise。 */
  start(scope: 'today' | 'all' = 'all'): Promise<void> {
    if (this.running !== null) return this.running
    this.running = this.run(scope).finally(() => {
      this.running = null
    })
    return this.running
  }

  private async run(scope: 'today' | 'all'): Promise<void> {
    this.stopped = false
    this.indexed = 0
    this.skipped = 0
    this.failedCount = 0

    const { files, unknown, complete } = await discoverSessions(this.deps.root)
    const seen = new Set<string>()

    // 未知代际：标记 failed/unsupported 并计数。绝不静默当 0 行（spec §11）。
    for (const u of unknown) {
      seen.add(u.id)
      this.deps.store.setRows(u.id, [])
      await this.deps.store.apply({
        id: u.id,
        fingerprint: '',
        sizeBytes: 0,
        captureEpoch: this.deps.store.allocateEpoch(),
        status: 'failed',
        failReason: 'unsupported',
        meta: { createdAt: 0, depth: 0, isSubagent: false },
        agg: [],
        inheritedRows: 0,
        warnings: 0,
      })
    }

    const cutoff = this.now() - this.recentWindowMs
    const inScope =
      scope === 'today' ? files.filter((f) => f.mtimeMs >= cutoff || this.dirty.has(f.id)) : files
    // 优先级：标脏 → 最近写入（spec §7.2）
    const queue = [...inScope].sort((a, b) => {
      const da = this.dirty.has(a.id) ? 0 : 1
      const db = this.dirty.has(b.id) ? 0 : 1
      if (da !== db) return da - db
      return b.mtimeMs - a.mtimeMs
    })

    this.report({
      phase: 'scanning',
      scope,
      total: queue.length,
      pending: queue.length,
      indexed: 0,
      skipped: 0,
      failed: 0,
      unknownGenerations: unknown.length,
    })

    let processed = 0
    for (const file of queue) {
      if (this.stopped) break
      seen.add(file.id)
      const outcome = await this.capture(file, false)
      if (outcome === 'ok') this.indexed += 1
      else if (outcome === 'skipped') this.skipped += 1
      else this.failedCount += 1
      this.dirty.delete(file.id)
      processed += 1
      this.report({
        indexed: this.indexed,
        skipped: this.skipped,
        failed: this.failedCount,
        pending: queue.length - processed,
      })
      if (processed % this.yieldEvery === 0) await yieldLoop()
    }

    // 只有"完整发现 + 全量范围 + 未被中断"才清理孤儿（spec §8：「未列出」≠「已删除」）
    if (complete && scope === 'all' && !this.stopped) {
      for (const entry of this.deps.store.entries()) {
        if (!seen.has(entry.id)) await this.deps.store.tombstone(entry.id, entry.fingerprint)
      }
    }

    await this.deps.store.flush()
    this.report({ phase: 'done', pending: 0 })
  }

  private async capture(file: SessionFile, retried: boolean): Promise<'ok' | 'skipped' | 'failed'> {
    const header = await readHeaderOnly(file)
    if (header === null) {
      await this.applyFailure(file, 'corrupt')
      return 'failed'
    }
    const token = changeTokenOf(file, header)
    const existing = this.deps.store.get(file.id)
    if (
      !this.dirty.has(file.id) &&
      existing !== undefined &&
      existing.status === 'indexed' &&
      existing.token === token
    ) {
      return 'skipped'
    }

    const before = this.deps.lastSeqOf?.(file.id) ?? null
    try {
      const log = await readSessionLog(file)
      const after = this.deps.lastSeqOf?.(file.id) ?? null
      // 读取是瞬时快照、不是订阅：期间有新事件就丢弃重读一次（spec §7.3）
      if (!retried && before !== null && after !== null && after !== before) {
        return await this.capture(file, true)
      }
      const effectiveHeader = log.header.id !== undefined ? log.header : header
      const result = extract({
        sessionId: file.id,
        header: effectiveHeader,
        inheritedEventCount: log.inheritedEventCount,
        events: log.events,
      })
      const entry: SessionEntry = {
        id: file.id,
        fingerprint: headerFingerprint(effectiveHeader),
        sizeBytes: file.size,
        token,
        generation: file.generation,
        captureEpoch: this.deps.store.allocateEpoch(),
        status: 'indexed',
        meta: result.meta,
        agg: result.agg,
        inheritedRows: result.inheritedRows,
        warnings: result.warnings + (result.failReason !== undefined ? 1 : 0),
      }
      this.deps.store.setRows(file.id, result.rows)
      await this.deps.store.apply(entry)
      return 'ok'
    } catch {
      await this.applyFailure(file, 'corrupt')
      return 'failed'
    }
  }

  private async applyFailure(file: SessionFile, reason: FailReason): Promise<void> {
    this.deps.store.setRows(file.id, [])
    await this.deps.store.apply({
      id: file.id,
      fingerprint: '',
      sizeBytes: file.size,
      token: changeTokenOf(file, {}),
      generation: file.generation,
      captureEpoch: this.deps.store.allocateEpoch(),
      status: 'failed',
      failReason: reason,
      meta: { createdAt: 0, depth: 0, isSubagent: false },
      agg: [],
      inheritedRows: 0,
      warnings: 0,
    })
  }
}
