import { createHash, randomBytes } from 'node:crypto'
import {
  existsSync,
  mkdirSync,
  readFileSync,
  readdirSync,
  renameSync,
  rmSync,
  statSync,
  unlinkSync,
  writeFileSync,
} from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { ToolError, errorMessage } from './types.js'
import type { SpillInfo } from './fastsh/parse.js'

export const RESULT_TTL_MS = 30 * 60 * 1000
export const RESULT_LRU_BYTES = 128 * 1024 * 1024
export const RESULT_MAX_BYTES = 16 * 1024 * 1024
export const RESULT_HANDLE_RE = /^res_[0-9a-f]{16}$/
export const DEFAULT_PAGE_LINES = 200
export const DEFAULT_PAGE_BYTES = 16 * 1024
export const MAX_PAGE_BYTES = 1024 * 1024

export interface ResultMeta {
  handle: string
  bytes: number
  lines: number
  preview: string
  createdAt: number
  source: 'put' | 'spill' | 'output'
}

export interface ResultRecord extends ResultMeta {
  content: string
}

export interface ResultPageOptions {
  offsetLine?: number
  limitLines?: number
  filterRegex?: string
  maxBytes?: number
}

export interface ResultPageData {
  handle: string
  totalLines: number
  totalBytes: number
  offsetLine: number
  returnedLines: number
  nextOffsetLine: number | null
  hasMore: boolean
  filtered: boolean
  matchCount: number | null
  text: string
}

export interface ResultReleaseData {
  released: string[]
  missing: string[]
}

interface StoredEntry {
  meta: ResultMeta
  content: string
}

interface SessionBucket {
  dir: string
  entries: Map<string, StoredEntry>
  bytes: number
}

function sessionHash(sessionId: string): string {
  return createHash('sha256').update(sessionId).digest('hex').slice(0, 24)
}

function countLines(text: string): number {
  if (text === '') return 0
  const parts = text.split('\n')
  return text.endsWith('\n') ? parts.length - 1 : parts.length
}

function previewOf(text: string, maxChars = 160): string {
  const firstLine = text.split('\n').slice(0, 3).join('\n')
  return firstLine.length <= maxChars ? firstLine : firstLine.slice(0, maxChars) + '…'
}

function isSpillFile(file: string): boolean {
  const resolved = path.resolve(file)
  const dir = path.dirname(resolved).toLowerCase()
  const base = path.basename(resolved).toLowerCase()
  const tmp = path.resolve(os.tmpdir()).toLowerCase()
  return dir === tmp && /^fastsh-out-.*\.txt$/.test(base)
}

/** 按 sessionId 隔离、TTL + LRU 的结果存储；大输出统一转成 res_<hex> 句柄。 */
export class ResultStore {
  private readonly buckets = new Map<string, SessionBucket>()
  private readonly rootDir: string
  private readonly now: () => number
  private readonly ttlMs: number
  private readonly lruBytes: number

  constructor(
    options: { rootDir?: string; ttlMs?: number; lruBytes?: number; now?: () => number } = {},
  ) {
    this.rootDir = options.rootDir ?? path.join(os.tmpdir(), 'dsh-fastsh', 'results')
    this.ttlMs = options.ttlMs ?? RESULT_TTL_MS
    this.lruBytes = options.lruBytes ?? RESULT_LRU_BYTES
    this.now = options.now ?? (() => Date.now())
  }

  private bucket(sessionId: string): SessionBucket {
    const hash = sessionHash(sessionId)
    let bucket = this.buckets.get(hash)
    if (bucket === undefined) {
      bucket = { dir: path.join(this.rootDir, hash), entries: new Map(), bytes: 0 }
      this.buckets.set(hash, bucket)
    }
    return bucket
  }

  private prune(bucket: SessionBucket): void {
    const cutoff = this.now() - this.ttlMs
    for (const [handle, entry] of [...bucket.entries]) {
      if (entry.meta.createdAt < cutoff) this.remove(bucket, handle)
    }
    while (bucket.bytes > this.lruBytes && bucket.entries.size > 0) {
      const oldest = bucket.entries.keys().next().value as string | undefined
      if (oldest === undefined) break
      this.remove(bucket, oldest)
    }
  }

  private remove(bucket: SessionBucket, handle: string): void {
    const entry = bucket.entries.get(handle)
    if (entry === undefined) return
    bucket.entries.delete(handle)
    bucket.bytes -= entry.meta.bytes
    try {
      unlinkSync(path.join(bucket.dir, `${handle}.json`))
    } catch {
      // 文件可能已被清理
    }
  }

  private persist(bucket: SessionBucket, entry: StoredEntry): void {
    try {
      mkdirSync(bucket.dir, { recursive: true })
      const target = path.join(bucket.dir, `${entry.meta.handle}.json`)
      const tmp = `${target}.${randomBytes(4).toString('hex')}.tmp`
      writeFileSync(tmp, JSON.stringify(entry), 'utf8')
      renameSync(tmp, target)
    } catch {
      // 落盘失败时仍保留内存副本
    }
  }

  private load(sessionId: string, handle: string): StoredEntry | undefined {
    if (!RESULT_HANDLE_RE.test(handle)) return undefined
    const bucket = this.bucket(sessionId)
    const cached = bucket.entries.get(handle)
    if (cached !== undefined) {
      if (cached.meta.createdAt < this.now() - this.ttlMs) {
        this.remove(bucket, handle)
        return undefined
      }
      // 刷新 LRU 顺序
      bucket.entries.delete(handle)
      bucket.entries.set(handle, cached)
      return cached
    }
    const file = path.join(bucket.dir, `${handle}.json`)
    if (!existsSync(file)) return undefined
    try {
      const parsed = JSON.parse(readFileSync(file, 'utf8')) as StoredEntry
      if (parsed.meta?.handle !== handle || typeof parsed.content !== 'string') return undefined
      if (parsed.meta.createdAt < this.now() - this.ttlMs) {
        unlinkSync(file)
        return undefined
      }
      bucket.entries.set(handle, parsed)
      bucket.bytes += parsed.meta.bytes
      this.prune(bucket)
      return parsed
    } catch {
      return undefined
    }
  }

  put(sessionId: string, content: string, source: ResultMeta['source'] = 'put'): ResultMeta {
    if (typeof content !== 'string')
      throw new ToolError('E_INVALID_ARGS', 'content must be a string')
    const buffer = Buffer.byteLength(content, 'utf8')
    if (buffer > RESULT_MAX_BYTES) {
      throw new ToolError(
        'E_INVALID_ARGS',
        `result content is too large (${buffer} bytes > ${RESULT_MAX_BYTES})`,
      )
    }
    const bucket = this.bucket(sessionId)
    this.prune(bucket)
    const handle = `res_${randomBytes(8).toString('hex')}`
    const meta: ResultMeta = {
      handle,
      bytes: buffer,
      lines: countLines(content),
      preview: previewOf(content),
      createdAt: this.now(),
      source,
    }
    const entry: StoredEntry = { meta, content }
    bucket.entries.set(handle, entry)
    bucket.bytes += buffer
    this.persist(bucket, entry)
    this.prune(bucket)
    return meta
  }

  get(sessionId: string, handle: string): ResultRecord {
    const entry = this.load(sessionId, handle)
    if (entry === undefined) {
      throw new ToolError('E_NOT_FOUND', `result ${handle} was not found or has expired`)
    }
    return { ...entry.meta, content: entry.content }
  }

  page(sessionId: string, handle: string, options: ResultPageOptions = {}): ResultPageData {
    const record = this.get(sessionId, handle)
    const lines = record.content.split('\n')
    const filtered = options.filterRegex !== undefined && options.filterRegex !== ''
    let selected: string[] = lines
    if (filtered) {
      let regex: RegExp
      try {
        regex = new RegExp(options.filterRegex as string)
      } catch (error) {
        throw new ToolError('E_INVALID_ARGS', `invalid filterRegex: ${errorMessage(error)}`)
      }
      selected = lines.filter((line) => regex.test(line))
    }
    const offset = Math.max(0, Math.floor(options.offsetLine ?? 0))
    const limit = Math.max(1, Math.floor(options.limitLines ?? DEFAULT_PAGE_LINES))
    const maxBytes = Math.min(
      MAX_PAGE_BYTES,
      Math.max(1, Math.floor(options.maxBytes ?? DEFAULT_PAGE_BYTES)),
    )
    const slice = selected.slice(offset, offset + limit)
    const outLines: string[] = []
    let used = 0
    let consumed = 0
    for (const line of slice) {
      const lineBytes = Buffer.byteLength(line, 'utf8') + (outLines.length > 0 ? 1 : 0)
      if (used + lineBytes > maxBytes) {
        if (outLines.length === 0) {
          // 单行超过 maxBytes：按字节截断该行
          const clipped = Buffer.from(line, 'utf8').subarray(0, maxBytes).toString('utf8')
          outLines.push(clipped + '… [line clipped]')
          consumed += 1
        }
        break
      }
      outLines.push(line)
      used += lineBytes
      consumed += 1
    }
    const next = offset + consumed
    const hasMore = next < selected.length
    return {
      handle,
      totalLines: record.lines,
      totalBytes: record.bytes,
      offsetLine: offset,
      returnedLines: consumed,
      nextOffsetLine: hasMore ? next : null,
      hasMore,
      filtered,
      matchCount: filtered ? selected.length : null,
      text: outLines.join('\n'),
    }
  }

  release(sessionId: string, handles: readonly string[]): ResultReleaseData {
    const bucket = this.bucket(sessionId)
    const released: string[] = []
    const missing: string[] = []
    for (const handle of handles) {
      if (bucket.entries.has(handle)) {
        this.remove(bucket, handle)
        released.push(handle)
      } else {
        missing.push(handle)
      }
    }
    return { released, missing }
  }

  /**
   * 接管 FastSH 溢写文件：只接受系统 TMP 根下的 fastsh-out-*.txt；读入 ResultStore 后删除临时文件。
   * 返回值永不暴露本地路径（file 被移除），无法接管时只保留字节/行数信息。
   */
  adoptSpill(sessionId: string, spill: SpillInfo): SpillInfo {
    const sanitized: SpillInfo = {
      truncated: true,
      ...(spill.bytes !== undefined ? { bytes: spill.bytes } : {}),
      ...(spill.lines !== undefined ? { lines: spill.lines } : {}),
    }
    const file = spill.file
    if (file === undefined || !isSpillFile(file)) return sanitized
    try {
      const stat = statSync(file)
      if (!stat.isFile() || stat.size > RESULT_MAX_BYTES) return sanitized
      const content = readFileSync(file, 'utf8')
      const meta = this.put(sessionId, content, 'spill')
      try {
        unlinkSync(file)
      } catch {
        // 删除失败不影响结果可用性
      }
      return { truncated: true, handle: meta.handle, bytes: meta.bytes, lines: meta.lines }
    } catch {
      return sanitized
    }
  }

  /** 清理会话目录（测试与 dispose 用）。 */
  clearSession(sessionId: string): void {
    const hash = sessionHash(sessionId)
    const bucket = this.buckets.get(hash)
    if (bucket !== undefined) {
      for (const handle of [...bucket.entries.keys()]) this.remove(bucket, handle)
      this.buckets.delete(hash)
    }
    try {
      const dir = path.join(this.rootDir, hash)
      if (existsSync(dir) && readdirSync(dir).length === 0)
        rmSync(dir, { recursive: true, force: true })
    } catch {
      // ignore
    }
  }

  dispose(): void {
    for (const sessionHashKey of [...this.buckets.keys()]) {
      const bucket = this.buckets.get(sessionHashKey)
      if (bucket === undefined) continue
      for (const handle of [...bucket.entries.keys()]) this.remove(bucket, handle)
      this.buckets.delete(sessionHashKey)
    }
  }
}
