import { mkdtemp, readFile, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { ConfigStore } from '../src/config-store.js'
import { normalizeData } from '../src/data.js'
import { createSerialQueue } from '../src/save-queue.js'

async function tempFile(): Promise<string> {
  const dir = await mkdtemp(join(tmpdir(), 'dsh-quick-phrases-'))
  return join(dir, 'config.json')
}

describe('ConfigStore', () => {
  it('returns an empty library when the file does not exist', async () => {
    const store = new ConfigStore(await tempFile())
    expect(await store.load()).toEqual(normalizeData(undefined))
  })

  it('saves atomically and loads normalized data back', async () => {
    const file = await tempFile()
    const store = new ConfigStore(file)
    const data = normalizeData({
      phrases: [{ text: 'hello' }],
      mining: { counts: {}, ignored: [] },
    })
    expect(await store.save(data)).toBe(true)
    expect(await store.load()).toEqual(data)
    expect(JSON.parse(await readFile(file, 'utf8')).version).toBe(1)
  })

  it('serializes back-to-back saves so the last payload wins', async () => {
    const file = await tempFile()
    const store = new ConfigStore(file)
    const enqueue = createSerialQueue()
    const first = normalizeData({ phrases: [{ text: 'first' }] })
    const second = normalizeData({ phrases: [{ text: 'second' }] })
    const p1 = enqueue(() => store.save(first))
    const p2 = enqueue(() => store.save(second))
    expect(await p1).toBe(true)
    expect(await p2).toBe(true)
    expect((await store.load()).phrases[0]?.text).toBe('second')
  })

  it('backs up a corrupted file and falls back to an empty library', async () => {
    const file = await tempFile()
    await writeFile(file, '{not json', 'utf8')
    const store = new ConfigStore(file)
    expect(await store.load()).toEqual(normalizeData(undefined))
    const { readdir } = await import('node:fs/promises')
    const names = await readdir(join(file, '..'))
    expect(names.some((name) => name.startsWith('config.json.bak-'))).toBe(true)
  })
})
