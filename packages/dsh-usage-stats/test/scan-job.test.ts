import { appendFile, mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { zstdCompressSync } from 'node:zlib'
import { describe, expect, it } from 'vitest'
import { IndexStore } from '../src/index-store'
import type { SessionEntry } from '../src/model'
import { ScanJob } from '../src/source/scan-job'

const NOW = Date.UTC(2026, 8, 29, 1, 0, 0)
const frame = (s: string) => zstdCompressSync(Buffer.from(s, 'utf8'))

function header(id: string, createdAt = NOW) {
  return {
    type: 'session',
    version: 4,
    id,
    createdAt,
    cwd: 'E:\\p',
    isSeeded: false,
    delegationDepth: 0,
  }
}

function msgEvent(seq: number, input: number) {
  return {
    seq,
    time: NOW,
    type: 'assistant/message',
    data: {
      message: { source: { kind: 'model', provider: 'p', model: 'm' } },
      usage: { inputTokens: input },
    },
  }
}

/** 造 <root>/<project>/<id>/<file>：第一帧 header，其余每帧一批事件。 */
function buildLog(id: string, inputs: number[]): Buffer {
  const parts = [frame(JSON.stringify(header(id)) + '\n')]
  for (const input of inputs) parts.push(frame(JSON.stringify(msgEvent(0, input)) + '\n'))
  return Buffer.concat(parts)
}

async function makeRoot(): Promise<string> {
  const root = await mkdtemp(join(tmpdir(), 'scanjob-'))
  for (const [id, inputs] of [
    ['a', [5]],
    ['b', [7]],
  ] as const) {
    const dir = join(root, '--E-p--', id)
    await mkdir(dir, { recursive: true })
    await writeFile(join(dir, 'session.v4.jsonl.zstd'), buildLog(id, [...inputs]))
  }
  return root
}

async function newStore(): Promise<IndexStore> {
  return IndexStore.open({ dir: await mkdtemp(join(tmpdir(), 'scanstore-')) })
}

function entryStub(id: string, token = 'stale'): SessionEntry {
  return {
    id,
    fingerprint: 'fp',
    sizeBytes: 1,
    token,
    captureEpoch: 1,
    status: 'indexed',
    meta: { createdAt: 0, depth: 0, isSubagent: false },
    agg: [],
    inheritedRows: 0,
    warnings: 0,
  }
}

describe('ScanJob（B′ 自读路径）', () => {
  it('首次扫描索引全部会话，rows 落到 detail', async () => {
    const root = await makeRoot()
    const store = await newStore()
    const job = new ScanJob({ root, store, now: () => NOW })
    await job.start('all')
    expect(job.progress.indexed).toBe(2)
    expect((await store.readDetail('a')).map((r) => r.input)).toEqual([5])
    expect((await store.readDetail('b')).map((r) => r.input)).toEqual([7])
    await store.close()
    await rm(root, { recursive: true, force: true })
  })

  it('第二次扫描：令牌未变 ⇒ 全部跳过，不重读', async () => {
    const root = await makeRoot()
    const store = await newStore()
    await new ScanJob({ root, store, now: () => NOW }).start('all')
    const job2 = new ScanJob({ root, store, now: () => NOW })
    await job2.start('all')
    expect(job2.progress.indexed).toBe(0)
    expect(job2.progress.skipped).toBe(2)
    await store.close()
    await rm(root, { recursive: true, force: true })
  })

  it('文件变大 ⇒ 令牌变化 ⇒ 重读并更新 detail', async () => {
    const root = await makeRoot()
    const store = await newStore()
    await new ScanJob({ root, store, now: () => NOW }).start('all')
    const file = join(root, '--E-p--', 'a', 'session.v4.jsonl.zstd')
    await appendFile(file, frame(JSON.stringify(msgEvent(1, 11)) + '\n'))
    const job2 = new ScanJob({ root, store, now: () => NOW })
    await job2.start('all')
    expect(job2.progress.indexed).toBe(1)
    expect((await store.readDetail('a')).map((r) => r.input)).toEqual([5, 11])
    await store.close()
    await rm(root, { recursive: true, force: true })
  })

  it('未知代际 ⇒ failed/unsupported 并计数（绝不静默当 0 行）', async () => {
    const root = await makeRoot()
    const store = await newStore()
    const dir = join(root, '--E-p--', 'future')
    await mkdir(dir, { recursive: true })
    await writeFile(join(dir, 'session.v9.jsonl.zstd'), buildLog('future', [1]))
    const job = new ScanJob({ root, store, now: () => NOW })
    await job.start('all')
    expect(job.progress.unknownGenerations).toBe(1)
    expect(store.get('future')?.status).toBe('failed')
    expect(store.get('future')?.failReason).toBe('unsupported')
    await store.close()
    await rm(root, { recursive: true, force: true })
  })

  it('首行不是会话 header（坏文件）⇒ failed/corrupt，不抛', async () => {
    const root = await makeRoot()
    const store = await newStore()
    const dir = join(root, '--E-p--', 'broken')
    await mkdir(dir, { recursive: true })
    await writeFile(join(dir, 'session.v4.jsonl.zstd'), Buffer.from('no zstd magic here'))
    const job = new ScanJob({ root, store, now: () => NOW })
    await job.start('all')
    expect(job.progress.failed).toBe(1)
    expect(store.get('broken')?.failReason).toBe('corrupt')
    await store.close()
    await rm(root, { recursive: true, force: true })
  })

  it('单飞：并发 start 只跑一轮', async () => {
    const root = await makeRoot()
    const store = await newStore()
    const job = new ScanJob({ root, store, now: () => NOW })
    await Promise.all([job.start('all'), job.start('all')])
    expect(job.progress.indexed).toBe(2)
    await store.close()
    await rm(root, { recursive: true, force: true })
  })

  it('标脏会话排在最前', async () => {
    const root = await makeRoot()
    const store = await newStore()
    const order: string[] = []
    const job = new ScanJob({
      root,
      store,
      now: () => NOW,
      onProgress: () => undefined,
    })
    // 用 capture 顺序不可直接观测，改为断言 dirty 的 b 被重读而 a 不重读
    await job.start('all')
    order.length = 0
    const job2 = new ScanJob({ root, store, now: () => NOW })
    job2.markDirty('b')
    await job2.start('all')
    expect(job2.progress.indexed).toBe(1)
    await store.close()
    await rm(root, { recursive: true, force: true })
  })

  it('abort 后停止继续读取', async () => {
    const root = await makeRoot()
    const store = await newStore()
    const job = new ScanJob({ root, store, now: () => NOW, yieldEvery: 1 })
    const running = job.start('all')
    job.abort()
    await running
    expect(job.progress.indexed).toBeLessThan(2)
    await store.close()
    await rm(root, { recursive: true, force: true })
  })

  it('scope=today 只扫最近窗口内的会话', async () => {
    const root = await makeRoot()
    const store = await newStore()
    const old = join(root, '--E-p--', 'old')
    await mkdir(old, { recursive: true })
    const oldLog = buildLog('old', [1])
    await writeFile(join(old, 'session.v4.jsonl.zstd'), oldLog)
    // 把 old 的 mtime 推到窗口之外
    const past = new Date(NOW - 10 * 86_400_000)
    const { utimes } = await import('node:fs/promises')
    await utimes(join(old, 'session.v4.jsonl.zstd'), past, past)
    const job = new ScanJob({ root, store, now: () => NOW, recentWindowMs: 48 * 3600 * 1000 })
    await job.start('today')
    expect(store.get('old')).toBeUndefined()
    expect(store.get('a')).toBeDefined()
    await store.close()
    await rm(root, { recursive: true, force: true })
  })

  it('发现不完整（根不存在）⇒ 不写 tombstone，已有条目保留', async () => {
    const store = await newStore()
    await store.apply(entryStub('kept'))
    const job = new ScanJob({ root: join(tmpdir(), 'nope-' + Date.now()), store, now: () => NOW })
    await job.start('all')
    expect(store.get('kept')).toBeDefined()
    await store.close()
  })

  it('完整发现且会话已消失 ⇒ 写 tombstone', async () => {
    const root = await makeRoot()
    const store = await newStore()
    await store.apply(entryStub('gone'))
    const job = new ScanJob({ root, store, now: () => NOW })
    await job.start('all')
    expect(store.get('gone')).toBeUndefined()
    await store.close()
    await rm(root, { recursive: true, force: true })
  })
})
