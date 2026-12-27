import { existsSync, writeFileSync } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { describe, expect, it } from 'vitest'
import { ResultStore, RESULT_HANDLE_RE, RESULT_MAX_BYTES } from '../src/result-store.js'
import { ToolError } from '../src/types.js'
import { makeTempDir } from './helpers/mock-runtime.js'

function expectError(fn: () => unknown, code: string): void {
  try {
    fn()
  } catch (error) {
    expect(error).toBeInstanceOf(ToolError)
    expect((error as ToolError).code).toBe(code)
    return
  }
  throw new Error(`expected ToolError ${code}`)
}

describe('ResultStore', () => {
  it('put/get 返回句柄、行数与内容', () => {
    const store = new ResultStore({ rootDir: makeTempDir('dsh-fastsh-res-') })
    const meta = store.put('session-a', 'line1\nline2\nline3\n')
    expect(meta.handle).toMatch(RESULT_HANDLE_RE)
    expect(meta.lines).toBe(3)
    expect(meta.bytes).toBe(Buffer.byteLength('line1\nline2\nline3\n'))
    expect(meta.source).toBe('put')
    const record = store.get('session-a', meta.handle)
    expect(record.content).toBe('line1\nline2\nline3\n')
    store.dispose()
  })

  it('按 sessionId 隔离：其他会话读不到句柄', () => {
    const store = new ResultStore({ rootDir: makeTempDir('dsh-fastsh-res-') })
    const meta = store.put('session-a', 'secret')
    expectError(() => store.get('session-b', meta.handle), 'E_NOT_FOUND')
    expectError(() => store.page('session-b', meta.handle), 'E_NOT_FOUND')
    store.dispose()
  })

  it('page 支持 offsetLine/limitLines/filterRegex/maxBytes 与 nextOffsetLine', () => {
    const store = new ResultStore({ rootDir: makeTempDir('dsh-fastsh-res-') })
    const lines = Array.from({ length: 10 }, (_, i) => `line ${i} ${i % 2 === 0 ? 'even' : 'odd'}`)
    const meta = store.put('s', lines.join('\n'))
    const first = store.page('s', meta.handle, { offsetLine: 0, limitLines: 4 })
    expect(first.returnedLines).toBe(4)
    expect(first.hasMore).toBe(true)
    expect(first.nextOffsetLine).toBe(4)
    expect(first.text).toBe(lines.slice(0, 4).join('\n'))
    const second = store.page('s', meta.handle, { offsetLine: 4, limitLines: 10 })
    expect(second.returnedLines).toBe(6)
    expect(second.hasMore).toBe(false)
    expect(second.nextOffsetLine).toBeNull()
    const filtered = store.page('s', meta.handle, { filterRegex: 'even', limitLines: 100 })
    expect(filtered.filtered).toBe(true)
    expect(filtered.matchCount).toBe(5)
    expect(filtered.text.split('\n')).toHaveLength(5)
    const clipped = store.page('s', meta.handle, { maxBytes: 10, limitLines: 100 })
    expect(clipped.returnedLines).toBe(1)
    expect(clipped.text).toContain('line 0')
    store.dispose()
  })

  it('无效 filterRegex 抛 E_INVALID_ARGS；超限内容抛 E_INVALID_ARGS', () => {
    const store = new ResultStore({ rootDir: makeTempDir('dsh-fastsh-res-') })
    const meta = store.put('s', 'abc')
    expectError(() => store.page('s', meta.handle, { filterRegex: '(' }), 'E_INVALID_ARGS')
    expectError(() => store.put('s', 'x'.repeat(RESULT_MAX_BYTES + 1)), 'E_INVALID_ARGS')
    store.dispose()
  })

  it('release 报告 released 与 missing', () => {
    const store = new ResultStore({ rootDir: makeTempDir('dsh-fastsh-res-') })
    const a = store.put('s', 'a')
    const result = store.release('s', [a.handle, 'res_0000000000000000'])
    expect(result.released).toEqual([a.handle])
    expect(result.missing).toEqual(['res_0000000000000000'])
    expectError(() => store.get('s', a.handle), 'E_NOT_FOUND')
    store.dispose()
  })

  it('TTL 过期后读取失败', () => {
    let now = 1000
    const store = new ResultStore({
      rootDir: makeTempDir('dsh-fastsh-res-'),
      ttlMs: 100,
      now: () => now,
    })
    const meta = store.put('s', 'abc')
    now += 200
    expectError(() => store.get('s', meta.handle), 'E_NOT_FOUND')
    store.dispose()
  })

  it('LRU 超限时淘汰最旧条目', () => {
    const store = new ResultStore({ rootDir: makeTempDir('dsh-fastsh-res-'), lruBytes: 12 })
    const a = store.put('s', '123456')
    const b = store.put('s', '123456')
    expect(store.get('s', a.handle).content).toBe('123456')
    const c = store.put('s', '123456')
    expectError(() => store.get('s', b.handle), 'E_NOT_FOUND')
    expect(store.get('s', c.handle).content).toBe('123456')
    expect(store.get('s', a.handle).content).toBe('123456')
    store.dispose()
  })

  it('adoptSpill 接管 TMP 下的 fastsh-out-*.txt 并删除，拒绝其他路径', () => {
    const store = new ResultStore({ rootDir: makeTempDir('dsh-fastsh-res-') })
    const spillFile = path.join(os.tmpdir(), `fastsh-out-test-${Date.now()}.txt`)
    writeFileSync(spillFile, 'spilled content\nsecond line')
    const adopted = store.adoptSpill('s', { file: spillFile, bytes: 29, lines: 2, truncated: true })
    expect(adopted.handle).toMatch(RESULT_HANDLE_RE)
    expect(adopted.file).toBeUndefined()
    expect(existsSync(spillFile)).toBe(false)
    expect(store.get('s', adopted.handle as string).content).toBe('spilled content\nsecond line')
    const bad = path.join(makeTempDir('dsh-fastsh-bad-'), 'fastsh-out-x.txt')
    writeFileSync(bad, 'nope')
    const rejected = store.adoptSpill('s', { file: bad, truncated: true })
    expect(rejected.handle).toBeUndefined()
    expect(existsSync(bad)).toBe(true)
    store.dispose()
  })
})
