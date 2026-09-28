import { mkdtemp, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { IndexStore } from '../src/index-store'
import type { SessionEntry, UsageRow } from '../src/model'

function entry(id: string, epoch: number, fp = 'fp-' + id): SessionEntry {
  return {
    id,
    fingerprint: fp,
    sizeBytes: 100,
    captureEpoch: epoch,
    status: 'indexed',
    meta: { createdAt: 1, depth: 0, isSubagent: false },
    agg: [],
    inheritedRows: 0,
    warnings: 0,
  }
}

function row(input: number): UsageRow {
  return {
    time: 1,
    provider: 'p',
    model: 'm',
    input,
    cacheRead: 0,
    cacheWrite: 0,
    output: 0,
    reasoning: 0,
  }
}

async function tmp(): Promise<string> {
  return mkdtemp(join(tmpdir(), 'usage-index-'))
}

describe('IndexStore', () => {
  it('空目录打开为空，未降级', async () => {
    const dir = await tmp()
    const s = await IndexStore.open({ dir })
    expect(s.entries()).toEqual([])
    expect(s.degraded).toBe(false)
    await s.close()
  })

  it('apply + flush 后重开仍在（manifest 落盘）', async () => {
    const dir = await tmp()
    const a = await IndexStore.open({ dir })
    await a.apply(entry('s1', 1))
    await a.close()
    const b = await IndexStore.open({ dir })
    expect(b.get('s1')?.id).toBe('s1')
    await b.close()
  })

  it('captureEpoch 跨重启续用（单调不回退）', async () => {
    const dir = await tmp()
    const a = await IndexStore.open({ dir })
    await a.apply(entry('s1', 7))
    await a.close()
    const b = await IndexStore.open({ dir })
    expect(b.captureEpoch()).toBeGreaterThanOrEqual(7)
    await b.close()
  })

  it('epoch 守卫：更旧的写入被拒绝，不回退（spec §7.3）', async () => {
    const dir = await tmp()
    const s = await IndexStore.open({ dir })
    expect(await s.apply(entry('s1', 5))).toBe(true)
    expect(await s.apply(entry('s1', 3))).toBe(false)
    expect(s.get('s1')?.captureEpoch).toBe(5)
    await s.close()
  })

  it('tombstone 仅在指纹匹配时删除（spec §8，Review Focus #2）', async () => {
    const dir = await tmp()
    const s = await IndexStore.open({ dir })
    await s.apply(entry('s1', 1, 'fp-old'))
    expect(await s.tombstone('s1', 'fp-other')).toBe(false)
    expect(s.get('s1')).toBeDefined()
    expect(await s.tombstone('s1', 'fp-old')).toBe(true)
    expect(s.get('s1')).toBeUndefined()
    await s.close()
  })

  it('readDetail 按偏移取回 rows，limit 生效', async () => {
    const dir = await tmp()
    const s = await IndexStore.open({ dir })
    s.setRows('s1', [row(1), row(2), row(3)])
    await s.apply(entry('s1', 1))
    expect((await s.readDetail('s1', 2)).map((r) => r.input)).toEqual([1, 2])
    expect((await s.readDetail('s1')).map((r) => r.input)).toEqual([1, 2, 3])
    await s.close()
  })

  it('compact 每个 id 只保留 captureEpoch 最大的一行', async () => {
    const dir = await tmp()
    const s = await IndexStore.open({ dir })
    s.setRows('s1', [row(1)])
    await s.apply(entry('s1', 1))
    s.setRows('s2', [row(2)])
    await s.apply(entry('s2', 2))
    s.setRows('s1', [row(3)])
    await s.apply(entry('s1', 3))
    await s.compact()
    expect((await s.readDetail('s1')).map((r) => r.input)).toEqual([3])
    expect((await s.readDetail('s2')).map((r) => r.input)).toEqual([2])
    await s.close()
  })

  it('Review Focus #5：目录不可写时 degraded=true 且不抛', async () => {
    const base = await tmp()
    const blocked = join(base, 'usage')
    await writeFile(blocked, 'not a directory', 'utf8')
    const s = await IndexStore.open({ dir: blocked })
    await s.apply(entry('s1', 1))
    expect(s.degraded).toBe(true)
    expect(s.get('s1')).toBeDefined()
    await s.close()
  })
})
