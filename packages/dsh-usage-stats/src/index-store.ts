// 索引持久化：manifest.json（聚合，原子重写、批量落盘）+ index.jsonl（明细，append-only）
// + index.lock（跨进程独占）+ captureEpoch 守卫。契约见 spec §5 / §7.3 / §8。
import { randomUUID } from 'node:crypto'
import {
  appendFile,
  mkdir,
  open,
  readFile,
  rename,
  stat,
  unlink,
  writeFile,
} from 'node:fs/promises'
import { dirname, join } from 'node:path'
import {
  EXTRACTOR_VERSION,
  INDEX_SCHEMA_VERSION,
  type Manifest,
  type SessionEntry,
  type UsageRow,
} from './model'

const MANIFEST_FILE = 'manifest.json'
const DETAIL_FILE = 'index.jsonl'
const LOCK_FILE = 'index.lock'
const LOCK_STALE_MS = 60_000
const DEFAULT_FLUSH_EVERY = 20
const DEFAULT_COMPACT_BYTES = 32 * 1024 * 1024

export interface IndexStoreOptions {
  dir: string
  now?: () => number
  flushEvery?: number
  compactBytes?: number
}

interface DetailLine {
  v: number
  id: string
  captureEpoch: number
  rows: UsageRow[]
}

async function fsyncFile(path: string): Promise<void> {
  const fh = await open(path, 'r+')
  try {
    await fh.sync()
  } finally {
    await fh.close()
  }
}

/** Windows 不支持目录 fsync；失败一律忽略（best-effort，spec §8）。 */
async function fsyncDir(path: string): Promise<void> {
  try {
    const fh = await open(path, 'r')
    try {
      await fh.sync()
    } finally {
      await fh.close()
    }
  } catch {
    /* ignored */
  }
}

async function writeAtomic(path: string, text: string): Promise<void> {
  const tmp = path + '.tmp-' + randomUUID()
  await writeFile(tmp, text, 'utf8')
  await fsyncFile(tmp)
  await rename(tmp, path)
  await fsyncDir(dirname(path))
}

export class IndexStore {
  private readonly dir: string
  private readonly now: () => number
  private readonly flushEvery: number
  private readonly compactBytes: number
  private readonly byId = new Map<string, SessionEntry>()
  private readonly pendingRows = new Map<string, UsageRow[]>()
  private readonly detailPath: string
  private readonly manifestPath: string
  private readonly lockPath: string
  private manifest: Manifest
  private detailBytes = 0
  private pending = 0
  private dirtySinceFlush = false
  private _degraded = false
  private closed = false

  private constructor(opts: IndexStoreOptions, manifest: Manifest, detailBytes: number) {
    this.dir = opts.dir
    this.now = opts.now ?? (() => Date.now())
    this.flushEvery = opts.flushEvery ?? DEFAULT_FLUSH_EVERY
    this.compactBytes = opts.compactBytes ?? DEFAULT_COMPACT_BYTES
    this.manifest = manifest
    this.detailBytes = detailBytes
    this.detailPath = join(this.dir, DETAIL_FILE)
    this.manifestPath = join(this.dir, MANIFEST_FILE)
    this.lockPath = join(this.dir, LOCK_FILE)
    for (const e of manifest.entries) this.byId.set(e.id, e)
  }

  static async open(opts: IndexStoreOptions): Promise<IndexStore> {
    let manifest: Manifest | null = null
    try {
      await mkdir(opts.dir, { recursive: true })
      const text = await readFile(join(opts.dir, MANIFEST_FILE), 'utf8')
      const parsed = JSON.parse(text) as Manifest
      if (
        parsed.schemaVersion === INDEX_SCHEMA_VERSION &&
        parsed.extractorVersion === EXTRACTOR_VERSION &&
        Array.isArray(parsed.entries)
      ) {
        manifest = parsed
      }
    } catch {
      /* 首次运行 / 版本不匹配 / 损坏 → 全新 manifest（spec §8：extractorVersion 不匹配即重建） */
    }
    if (manifest === null) {
      manifest = {
        schemaVersion: INDEX_SCHEMA_VERSION,
        extractorVersion: EXTRACTOR_VERSION,
        backendEpoch: randomUUID(),
        captureEpoch: 0,
        entries: [],
      }
    } else {
      // backendEpoch 标识"本次进程"，captureEpoch 跨重启续用（spec §5.2）
      manifest = { ...manifest, backendEpoch: randomUUID() }
    }
    let detailBytes = 0
    try {
      detailBytes = (await stat(join(opts.dir, DETAIL_FILE))).size
    } catch {
      detailBytes = 0
    }
    return new IndexStore(opts, manifest, detailBytes)
  }

  get degraded(): boolean {
    return this._degraded
  }

  captureEpoch(): number {
    return this.manifest.captureEpoch
  }

  entries(): SessionEntry[] {
    return [...this.byId.values()]
  }

  get(id: string): SessionEntry | undefined {
    return this.byId.get(id)
  }

  /** 分配一个新的 captureEpoch（scan-job 写入前调用，保证 writes 全序）。 */
  allocateEpoch(): number {
    this.manifest.captureEpoch += 1
    return this.manifest.captureEpoch
  }

  /** scan-job 把待落盘的明细行挂到 entry 上，由 apply 一并写入 detail。 */
  setRows(id: string, rows: UsageRow[]): void {
    this.pendingRows.set(id, rows)
  }

  async apply(entry: SessionEntry): Promise<boolean> {
    const existing = this.byId.get(entry.id)
    if (existing !== undefined && existing.captureEpoch > entry.captureEpoch) return false
    if (entry.captureEpoch > this.manifest.captureEpoch) {
      this.manifest.captureEpoch = entry.captureEpoch
    }
    const rows = this.pendingRows.get(entry.id) ?? []
    this.pendingRows.delete(entry.id)
    const text =
      JSON.stringify({
        v: INDEX_SCHEMA_VERSION,
        id: entry.id,
        captureEpoch: entry.captureEpoch,
        rows,
      } satisfies DetailLine) + '\n'
    const bytes = Buffer.byteLength(text)
    const offset = this.detailBytes
    if (!(await this.tryAppend(text))) {
      // 落盘失败：内存照常可用，标记降级（spec §11）
      this.byId.set(entry.id, { ...entry })
      this.syncManifestEntries()
      this.dirtySinceFlush = true
      this.pending += 1
      return true
    }
    this.detailBytes += bytes
    this.byId.set(entry.id, { ...entry, detail: { offset, length: bytes } })
    this.syncManifestEntries()
    this.dirtySinceFlush = true
    this.pending += 1
    if (this.pending >= this.flushEvery) await this.flush()
    else if (this.detailBytes > this.compactBytes) await this.compact()
    return true
  }

  private async tryAppend(text: string): Promise<boolean> {
    try {
      await appendFile(this.detailPath, text, 'utf8')
      return true
    } catch {
      this._degraded = true
      return false
    }
  }

  private syncManifestEntries(): void {
    this.manifest.entries = [...this.byId.values()]
  }

  async tombstone(id: string, fingerprint: string): Promise<boolean> {
    const existing = this.byId.get(id)
    if (existing === undefined) return false
    if (existing.fingerprint !== fingerprint) return false
    this.byId.delete(id)
    this.syncManifestEntries()
    this.dirtySinceFlush = true
    await this.flush()
    return true
  }

  async readDetail(id: string, limit = Number.POSITIVE_INFINITY): Promise<UsageRow[]> {
    const entry = this.byId.get(id)
    if (entry?.detail === undefined) return []
    try {
      const fh = await open(this.detailPath, 'r')
      try {
        const buf = Buffer.alloc(entry.detail.length)
        await fh.read(buf, 0, entry.detail.length, entry.detail.offset)
        const line = JSON.parse(buf.toString('utf8').trim()) as DetailLine
        return Array.isArray(line.rows) ? line.rows.slice(0, limit) : []
      } finally {
        await fh.close()
      }
    } catch {
      return []
    }
  }

  /** 只有真正有改动时才写盘（spec §5.3：批量落盘，不是每次 apply 都重写 manifest）。 */
  async flush(force = false): Promise<void> {
    if (!force && !this.dirtySinceFlush) return
    this.dirtySinceFlush = false
    this.pending = 0
    this.syncManifestEntries()
    try {
      await writeAtomic(this.manifestPath, JSON.stringify(this.manifest))
    } catch {
      this._degraded = true
    }
  }

  /** 压缩：每个 id 只保留 captureEpoch 最大的一行。全程持锁（spec §8）。 */
  async compact(): Promise<void> {
    await this.withLock(async () => {
      let text = ''
      try {
        text = await readFile(this.detailPath, 'utf8')
      } catch {
        return
      }
      const best = new Map<string, DetailLine>()
      for (const raw of text.split('\n')) {
        if (raw.trim().length === 0) continue
        let line: DetailLine
        try {
          line = JSON.parse(raw) as DetailLine
        } catch {
          continue // 半行/损坏行跳过（spec §8）
        }
        const prev = best.get(line.id)
        if (prev === undefined || line.captureEpoch > prev.captureEpoch) best.set(line.id, line)
      }
      let out = ''
      let offset = 0
      for (const line of best.values()) {
        const s = JSON.stringify(line) + '\n'
        const bytes = Buffer.byteLength(s)
        const e = this.byId.get(line.id)
        if (e !== undefined) this.byId.set(line.id, { ...e, detail: { offset, length: bytes } })
        out += s
        offset += bytes
      }
      try {
        await writeAtomic(this.detailPath, out)
        this.detailBytes = offset
        this.syncManifestEntries()
        this.dirtySinceFlush = true
        await this.flush()
      } catch {
        this._degraded = true
      }
    })
  }

  private async withLock<T>(fn: () => Promise<T>): Promise<T> {
    for (let attempt = 0; attempt < 2; attempt++) {
      try {
        const fh = await open(this.lockPath, 'wx')
        await fh.writeFile(String(process.pid) + ':' + this.now())
        await fh.close()
      } catch (err) {
        if ((err as { code?: string }).code !== 'EEXIST') throw err
        const st = await stat(this.lockPath).catch(() => null)
        if (st !== null && this.now() - st.mtimeMs > LOCK_STALE_MS) {
          await unlink(this.lockPath).catch(() => undefined)
          continue
        }
        throw new Error('index lock is held by another process')
      }
      try {
        return await fn()
      } finally {
        await unlink(this.lockPath).catch(() => undefined)
      }
    }
    throw new Error('index lock unavailable')
  }

  async close(): Promise<void> {
    this.closed = true
    await this.flush(true)
  }
}
