/**
 * 普通 fork 的谱系推断。
 *
 * 官方 fork 只复制稳定前缀，不记录 source；这里只读会话日志的 header 和前缀字节，
 * 用前缀指纹把同源 fork 归到原会话。不解析、不保存、不发送会话正文。
 */
import { createHash } from 'node:crypto'
import { createReadStream } from 'node:fs'
import { readdir, stat } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { Duplex, Readable } from 'node:stream'
import * as zlib from 'node:zlib'
import type { LineageLink, LineagePayload } from './lineage-contract.js'

const PREFIX_BYTES = 32 * 1024
const LEVELS = [1024, 2048, 4096, 8192, 16384, 32768] as const
const CACHE_TTL_MS = 30_000
const READ_CONCURRENCY = 8
const END_SEED = Buffer.from('"type":"session/end-seed"')

type ZstdFactory = () => Duplex

interface SessionPrefix {
  readonly id: string
  readonly seeded: boolean
  readonly createdAt: number
  readonly prefix: Buffer
  readonly seedEnd: number | undefined
  readonly version: number
  readonly mtimeMs: number
}

export interface LineageIndex {
  load(force?: boolean): Promise<LineagePayload>
}

interface FileEntry {
  readonly path: string
  readonly version: number
  readonly mtimeMs: number
}

function versionOf(file: string): number {
  const match = /\.v(\d+)\.jsonl(?:\.zstd)?$/.exec(file)
  return match === null ? 0 : Number(match[1])
}

async function collectFiles(directory: string): Promise<FileEntry[]> {
  const out: FileEntry[] = []
  const walk = async (dir: string): Promise<void> => {
    let entries
    try {
      entries = await readdir(dir, { withFileTypes: true })
    } catch {
      return
    }
    for (const entry of entries) {
      const path = join(dir, entry.name)
      if (entry.isDirectory()) {
        await walk(path)
        continue
      }
      if (!entry.name.startsWith('session')) continue
      if (!entry.name.endsWith('.jsonl') && !entry.name.endsWith('.jsonl.zstd')) continue
      try {
        const info = await stat(path)
        out.push({ path, version: versionOf(path), mtimeMs: info.mtimeMs })
      } catch {
        // 会话日志可能在扫描期间被清理，跳过即可。
      }
    }
  }
  await walk(directory)
  return out
}

/**
 * 同一会话可能同时有旧的 session.v3/v4.jsonl 与当前的 session.jsonl(.zstd)；
 * 当前格式没有版本号，按最高优先级处理，没有当前文件时再取最高版本。
 */
function preferredFiles(files: readonly FileEntry[]): string[] {
  const bySession = new Map<string, FileEntry>()
  for (const file of files) {
    const key = dirname(file.path)
    const previous = bySession.get(key)
    const rank = (entry: FileEntry): number =>
      entry.version === 0 ? Number.MAX_SAFE_INTEGER : entry.version
    if (
      previous === undefined ||
      rank(file) > rank(previous) ||
      (rank(file) === rank(previous) && file.mtimeMs > previous.mtimeMs)
    ) {
      bySession.set(key, file)
    }
  }
  return [...bySession.values()].map((file) => file.path)
}

function headerOf(buffer: Buffer): Record<string, unknown> | undefined {
  const newline = buffer.indexOf(10)
  if (newline <= 0) return undefined
  try {
    const value = JSON.parse(buffer.subarray(0, newline).toString('utf8')) as unknown
    return typeof value === 'object' && value !== null
      ? (value as Record<string, unknown>)
      : undefined
  } catch {
    return undefined
  }
}

async function readPrefix(file: string): Promise<SessionPrefix | undefined> {
  const source = createReadStream(file)
  const factory = (zlib as unknown as { createZstdDecompress?: ZstdFactory }).createZstdDecompress
  const decompressor =
    file.endsWith('.zstd') && factory !== undefined ? factory.call(zlib) : undefined
  const stream: Readable = decompressor ?? source
  if (decompressor !== undefined) source.pipe(decompressor)

  let data = Buffer.alloc(0)
  try {
    for await (const chunk of stream) {
      data = Buffer.concat([
        data,
        Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk as Uint8Array),
      ])
      const newline = data.indexOf(10)
      if (newline > 0 && data.length >= newline + 1 + PREFIX_BYTES) break
      if (newline < 0 && data.length > PREFIX_BYTES + 4096) break
    }
  } catch {
    return undefined
  } finally {
    stream.destroy()
    if (stream !== source) source.destroy()
  }

  const header = headerOf(data)
  const id = header?.id
  if (header?.type !== 'session' || typeof id !== 'string' || id === '') return undefined
  const newline = data.indexOf(10)
  if (newline < 0) return undefined
  const prefix = data.subarray(newline + 1, newline + 1 + PREFIX_BYTES)
  const seedEnd = prefix.indexOf(END_SEED)
  return {
    id,
    seeded: header.isSeeded === true,
    createdAt: typeof header.createdAt === 'number' ? header.createdAt : 0,
    prefix,
    seedEnd: seedEnd < 0 ? undefined : seedEnd,
    version: versionOf(file),
    mtimeMs: 0,
  }
}

function hashAt(prefix: Buffer, length: number): string | undefined {
  if (length > prefix.length) return undefined
  return createHash('sha256').update(prefix.subarray(0, length)).digest('hex')
}

function levelFor(session: SessionPrefix): { level: number; hash: string } | undefined {
  const inherited = session.seedEnd ?? session.prefix.length
  const level = LEVELS.filter((candidate) => candidate <= inherited).at(-1)
  if (level === undefined) return undefined
  const hash = hashAt(session.prefix, level)
  return hash === undefined ? undefined : { level, hash }
}

/** 扫描 sessions 根目录；返回普通 fork → 同源会话的推断关系。 */
export async function scanLineage(directory: string): Promise<LineagePayload> {
  const files = preferredFiles(await collectFiles(directory))
  const sessions: SessionPrefix[] = []
  let cursor = 0
  const worker = async (): Promise<void> => {
    for (;;) {
      const index = cursor++
      if (index >= files.length) return
      const session = await readPrefix(files[index])
      if (session !== undefined) sessions.push(session)
    }
  }
  await Promise.all(Array.from({ length: READ_CONCURRENCY }, () => worker()))

  const indexes = new Map<number, Map<string, SessionPrefix[]>>(
    LEVELS.map((level) => [level, new Map<string, SessionPrefix[]>()]),
  )
  for (const session of sessions) {
    for (const level of LEVELS) {
      const hash = hashAt(session.prefix, level)
      if (hash === undefined) continue
      const index = indexes.get(level)
      const list = index?.get(hash) ?? []
      list.push(session)
      index?.set(hash, list)
    }
  }

  const links: Record<string, LineageLink> = {}
  for (const session of sessions) {
    if (!session.seeded) continue
    const own = levelFor(session)
    if (own === undefined) continue
    const candidates = (indexes.get(own.level)?.get(own.hash) ?? []).filter(
      (candidate) => candidate.id !== session.id,
    )
    const roots = candidates.filter((candidate) => !candidate.seeded)
    if (roots.length === 1) {
      links[session.id] = { parentId: roots[0].id, confidence: 'high' }
      continue
    }
    if (roots.length > 1) continue
    const older = candidates
      .filter((candidate) => candidate.createdAt < session.createdAt)
      .sort((a, b) => b.createdAt - a.createdAt)[0]
    if (older !== undefined) {
      links[session.id] = { parentId: older.id, confidence: 'medium' }
    }
  }

  return { links, scannedAt: Date.now() }
}

export function createLineageIndex(directory: string): LineageIndex {
  let cached: LineagePayload | undefined
  let cachedAt = 0
  let loading: Promise<LineagePayload> | undefined
  return {
    async load(force = false): Promise<LineagePayload> {
      if (!force && cached !== undefined && Date.now() - cachedAt < CACHE_TTL_MS) return cached
      if (loading !== undefined) return loading
      loading = scanLineage(directory)
        .then((payload) => {
          cached = payload
          cachedAt = Date.now()
          return payload
        })
        .finally(() => {
          loading = undefined
        })
      return loading
    },
  }
}
