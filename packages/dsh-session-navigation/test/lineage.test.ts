import { mkdtemp, mkdir, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { scanLineage } from '../src/lineage.js'

const roots: string[] = []

afterEach(async () => {
  await Promise.all(roots.splice(0).map((root) => rm(root, { recursive: true, force: true })))
})

function prefixEvents(marker: string, count = 6): string[] {
  return Array.from({ length: count }, (_, index) =>
    JSON.stringify({
      type: 'test/prefix',
      seq: index,
      data: { text: marker.repeat(5000) },
    }),
  )
}

async function writeSession(
  root: string,
  id: string,
  options: {
    seeded: boolean
    events: string[]
    seed?: boolean
    version?: number
    createdAt?: number
  },
): Promise<void> {
  const directory = join(root, 'workspace', 'session-' + id)
  await mkdir(directory, { recursive: true })
  const header = JSON.stringify({
    type: 'session',
    version: 4,
    id,
    createdAt: options.createdAt ?? (options.seeded ? 200 : 100),
    isSeeded: options.seeded,
  })
  const lines = [header, ...options.events]
  if (options.seed === true) {
    lines.push(JSON.stringify({ type: 'session/end-seed', seq: options.events.length }))
    lines.push(JSON.stringify({ type: 'test/after-seed', seq: options.events.length + 1 }))
  }
  const version = options.version ?? 4
  const name = version === 0 ? 'session.jsonl' : 'session.v' + version + '.jsonl'
  await writeFile(join(directory, name), lines.join('\n') + '\n', 'utf8')
}

describe('普通 fork 谱系推断', () => {
  it('把同源 seeded 会话归到非 seeded 原会话', async () => {
    const root = await mkdtemp(join(tmpdir(), 'dsh-lineage-'))
    roots.push(root)
    const shared = prefixEvents('a')
    await writeSession(root, 'original', { seeded: false, events: shared })
    await writeSession(root, 'fork', { seeded: true, events: shared, seed: true })
    const payload = await scanLineage(root)
    expect(payload.links.fork).toEqual({ parentId: 'original', confidence: 'high' })
  })

  it('前缀不同的会话不会误连', async () => {
    const root = await mkdtemp(join(tmpdir(), 'dsh-lineage-'))
    roots.push(root)
    await writeSession(root, 'a', { seeded: false, events: prefixEvents('a') })
    await writeSession(root, 'b', { seeded: true, events: prefixEvents('b'), seed: true })
    const payload = await scanLineage(root)
    expect(payload.links).toEqual({})
  })

  it('没有原会话时只在 seeded 组内按时间降级连到更早的一条', async () => {
    const root = await mkdtemp(join(tmpdir(), 'dsh-lineage-'))
    roots.push(root)
    const shared = prefixEvents('c')
    await writeSession(root, 'older', {
      seeded: true,
      events: shared,
      seed: true,
      createdAt: 100,
    })
    await writeSession(root, 'newer', {
      seeded: true,
      events: shared,
      seed: true,
      createdAt: 200,
    })
    const payload = await scanLineage(root)
    expect(payload.links.newer?.parentId).toBe('older')
    expect(payload.links.newer?.confidence).toBe('medium')
  })

  it('同一目录同时有当前无版本文件与旧版本文件时读取当前文件', async () => {
    const root = await mkdtemp(join(tmpdir(), 'dsh-lineage-'))
    roots.push(root)
    const shared = prefixEvents('d')
    const directory = join(root, 'workspace', 'session-original')
    await mkdir(directory, { recursive: true })
    const header = (seeded: boolean): string =>
      JSON.stringify({
        type: 'session',
        version: 4,
        id: 'original',
        createdAt: 100,
        isSeeded: seeded,
      })
    await writeFile(
      join(directory, 'session.jsonl'),
      [header(false), ...shared, ''].join('\n'),
      'utf8',
    )
    await writeFile(
      join(directory, 'session.v4.jsonl'),
      [header(false), ...prefixEvents('e'), ''].join('\n'),
      'utf8',
    )
    await writeSession(root, 'fork', { seeded: true, events: shared, seed: true, version: 0 })
    const payload = await scanLineage(root)
    expect(payload.links.fork).toEqual({ parentId: 'original', confidence: 'high' })
  })
})
