import { mkdtempSync, readFileSync, writeFileSync, existsSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { readJson, writeJsonAtomic, removeFile } from '../src/store.js'

let dirs: string[] = []
function tmpDir() {
  const d = mkdtempSync(join(tmpdir(), 'dss-store-'))
  dirs.push(d)
  return d
}
afterEach(() => {
  for (const d of dirs) rmSync(d, { recursive: true, force: true })
  dirs = []
})

describe('store', () => {
  it('readJson：文件不存在返回 fallback', async () => {
    const f = join(tmpDir(), 'nope.json')
    expect(await readJson(f, { a: 1 })).toEqual({ a: 1 })
  })
  it('readJson：解析损坏 JSON 返回 fallback', async () => {
    const f = join(tmpDir(), 'bad.json')
    writeFileSync(f, '{oops')
    expect(await readJson(f, { a: 1 })).toEqual({ a: 1 })
  })
  it('writeJsonAtomic：写出合法 JSON（含换行尾）且可回读', async () => {
    const f = join(tmpDir(), 'cfg.json')
    await writeJsonAtomic(f, { autoSync: true, n: 42 })
    const raw = readFileSync(f, 'utf8')
    expect(raw.endsWith('\n')).toBe(true)
    expect(JSON.parse(raw)).toEqual({ autoSync: true, n: 42 })
  })
  it('writeJsonAtomic：覆盖已有文件', async () => {
    const f = join(tmpDir(), 'cfg.json')
    await writeJsonAtomic(f, { v: 1 })
    await writeJsonAtomic(f, { v: 2 })
    expect(await readJson(f, null)).toEqual({ v: 2 })
  })
  it('removeFile：删除文件（不存在静默成功）', async () => {
    const f = join(tmpDir(), 'gone.json')
    writeFileSync(f, '{}')
    await removeFile(f)
    expect(existsSync(f)).toBe(false)
    await removeFile(join(tmpDir(), 'never.json'))
  })
})
