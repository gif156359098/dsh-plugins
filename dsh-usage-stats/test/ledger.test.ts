import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { decodeLine, encodeRow, Ledger, type LedgerRow } from '../src/ledger'

let dir: string
let file: string
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'usage-ledger-'))
  file = join(dir, 'usage.jsonl')
})
afterEach(() => {
  rmSync(dir, { recursive: true, force: true })
})

const row = (over: Partial<LedgerRow> = {}): LedgerRow => ({
  v: 1,
  time: 1_700_000_000_000,
  session: 's1',
  provider: 'deepseek',
  model: 'deepseek-v4-flash',
  input: 10,
  cacheRead: 2,
  output: 3,
  reasoning: 1,
  cacheWrite: 0,
  ...over,
})

describe('encode/decode', () => {
  it('round-trips a row', () => {
    const line = encodeRow(row())
    expect(JSON.parse(line)).toEqual(row())
    expect(decodeLine(line)).toEqual(row())
  })
  it('returns null for garbage lines', () => {
    expect(decodeLine('not json')).toBeNull()
    expect(decodeLine('{}')).toBeNull()
    expect(decodeLine('{"v":1}')).toBeNull()
    expect(decodeLine('')).toBeNull()
  })
})

describe('Ledger', () => {
  it('appends and reads back in order', async () => {
    const l = new Ledger(file)
    await l.append(row({ time: 1 }))
    await l.append(row({ time: 2 }))
    const { rows, corrupted } = await l.readAll()
    expect(rows.map((r) => r.time)).toEqual([1, 2])
    expect(corrupted).toBe(0)
  })
  it('tolerates a corrupted line between good ones', async () => {
    const l = new Ledger(file)
    await l.append(row({ time: 1 }))
    await l.append(row({ time: 2 }))
    writeFileSync(
      file,
      encodeRow(row({ time: 0 })) + '\nbroken\n' + encodeRow(row({ time: 3 })) + '\n',
    )
    const { rows, corrupted } = await l.readAll()
    expect(rows.map((r) => r.time)).toEqual([0, 3])
    expect(corrupted).toBe(1)
  })
  it('prunes rows older than the cutoff and rewrites', async () => {
    const l = new Ledger(file)
    await l.append(row({ time: 100 }))
    await l.append(row({ time: 200 }))
    const removed = await l.prune(150)
    expect(removed).toBe(1)
    const { rows } = await l.readAll()
    expect(rows.map((r) => r.time)).toEqual([200])
  })
  it('creates missing directories on append', async () => {
    const nested = join(dir, 'a', 'b', 'usage.jsonl')
    const l = new Ledger(nested)
    await l.append(row())
    const { rows } = await l.readAll()
    expect(rows.length).toBe(1)
  })
})
