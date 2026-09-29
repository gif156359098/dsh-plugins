import { mkdir, mkdtemp, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { zstdCompressSync } from 'node:zlib'
import { describe, expect, it } from 'vitest'
import {
  changeTokenOf,
  discoverSessions,
  inheritedCutOf,
  parseGeneration,
  readHeaderOnly,
  readSessionLog,
} from '../src/source/session-files'

const HEADER = {
  type: 'session',
  version: 4,
  id: 'sess-1',
  createdAt: 1790565529067,
  cwd: 'E:\\proj',
  isSeeded: false,
  delegationDepth: 0,
}
const frame = (s: string) => zstdCompressSync(Buffer.from(s, 'utf8'))

/** 造一个真实形状的会话文件：第一帧是 header 行，其余每帧一批事件行。 */
function buildLog(header: object, batches: object[][]): Buffer {
  const parts = [frame(JSON.stringify(header) + '\n')]
  for (const b of batches) parts.push(frame(b.map((e) => JSON.stringify(e)).join('\n') + '\n'))
  return Buffer.concat(parts)
}

async function fixtureRoot(): Promise<string> {
  const root = await mkdtemp(join(tmpdir(), 'sessions-'))
  const dir = join(root, '--E-proj--', 'sess-1')
  await mkdir(dir, { recursive: true })
  await writeFile(
    join(dir, 'session.jsonl.zstd'),
    buildLog(HEADER, [[{ seq: 0, time: 1, type: 'turn/start' }]]),
  )
  const dir2 = join(root, '--E-proj--', 'sess-2')
  await mkdir(dir2, { recursive: true })
  await writeFile(
    join(dir2, 'session.v3.jsonl.zstd'),
    buildLog(HEADER, [[{ seq: 0, time: 2, type: 'turn/start' }]]),
  )
  await writeFile(
    join(dir2, 'session.v4.jsonl.zstd'),
    buildLog(HEADER, [[{ seq: 0, time: 3, type: 'turn/start' }]]),
  )
  const dir3 = join(root, '--E-proj--', 'sess-9')
  await mkdir(dir3, { recursive: true })
  await writeFile(join(dir3, 'session.v9.jsonl.zstd'), buildLog(HEADER, []))
  await writeFile(join(dir2, 'notes.txt'), 'ignore me')
  return root
}

describe('parseGeneration', () => {
  it('无版本号 = v0，vN 取数字，其余返回 null', () => {
    expect(parseGeneration('session.jsonl.zstd')).toBe(0)
    expect(parseGeneration('session.v4.jsonl.zstd')).toBe(4)
    expect(parseGeneration('session.v10.jsonl.zstd')).toBe(10)
    expect(parseGeneration('session.v04.jsonl.zstd')).toBeNull()
    expect(parseGeneration('notes.txt')).toBeNull()
    expect(parseGeneration('session.v4.jsonl')).toBeNull()
  })
})

describe('discoverSessions', () => {
  it('每个会话目录只取代际最高的文件；未知代际单独收集', async () => {
    const root = await fixtureRoot()
    const { files, unknown } = await discoverSessions(root)
    expect(files.map((f) => f.id).sort()).toEqual(['sess-1', 'sess-2'])
    expect(files.find((f) => f.id === 'sess-2')?.generation).toBe(4)
    expect(unknown.map((u) => u.id)).toEqual(['sess-9'])
    expect(unknown[0].generation).toBe(9)
    for (const f of files) {
      expect(f.size).toBeGreaterThan(0)
      expect(typeof f.mtimeMs).toBe('number')
      expect(typeof f.ino).toBe('number')
    }
  })

  it('不存在的根目录返回空而不是抛，且 complete=false（禁止据此清孤儿）', async () => {
    const r = await discoverSessions(join(tmpdir(), 'definitely-not-here-' + Date.now()))
    expect(r.files).toEqual([])
    expect(r.unknown).toEqual([])
    expect(r.complete).toBe(false)
  })

  it('正常发现时 complete=true', async () => {
    const r = await discoverSessions(await fixtureRoot())
    expect(r.complete).toBe(true)
  })
})

describe('inheritedCutOf', () => {
  it('取最后一个 data.inherited===true 的 session/end-seed 之后的位置', () => {
    const events = [
      { seq: 0, time: 1, type: 'turn/start' },
      { seq: 508, time: 2, type: 'session/end-seed', data: { inherited: true } },
      { seq: 561, time: 3, type: 'session/end-seed', data: {} },
    ]
    expect(inheritedCutOf(events)).toBe(509)
  })
  it('没有该标记时为 0（非 seeded 会话）', () => {
    expect(inheritedCutOf([{ seq: 0, time: 1, type: 'turn/start' }])).toBe(0)
  })
})

describe('readHeaderOnly / readSessionLog / changeTokenOf', () => {
  it('只解第一帧即可拿到 header', async () => {
    const root = await fixtureRoot()
    const { files } = await discoverSessions(root)
    const f = files.find((x) => x.id === 'sess-1')
    const header = await readHeaderOnly(f!)
    expect(header?.id).toBe('sess-1')
    expect(header?.createdAt).toBe(HEADER.createdAt)
  })

  it('完整读取返回 header + 全部帧的事件 + cut', async () => {
    const root = await fixtureRoot()
    const { files } = await discoverSessions(root)
    const f = files.find((x) => x.id === 'sess-2')!
    const log = await readSessionLog(f)
    expect(log.header.id).toBe('sess-1')
    expect(log.events).toHaveLength(1)
    expect(log.badFrames).toBe(0)
    expect(log.inheritedEventCount).toBe(0)
  })

  it('changeTokenOf 组合 ino/size/mtimeMs 与 header 指纹；任一变化即不同', async () => {
    const root = await fixtureRoot()
    const { files } = await discoverSessions(root)
    const f = files.find((x) => x.id === 'sess-1')!
    const a = changeTokenOf(f, HEADER)
    expect(a).toBe(changeTokenOf({ ...f }, { ...HEADER }))
    expect(a).not.toBe(changeTokenOf({ ...f, size: f.size + 1 }, HEADER))
    expect(a).not.toBe(changeTokenOf({ ...f, mtimeMs: f.mtimeMs + 1 }, HEADER))
    expect(a).not.toBe(changeTokenOf(f, { ...HEADER, createdAt: 1 }))
  })
})
