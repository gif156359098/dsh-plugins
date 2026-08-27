// test/file-index.test.ts
import { describe, expect, it } from 'vitest'
import { createFileIndex, type FileIndexEntry } from '../src/client/file-index.js'

const ENTRIES: FileIndexEntry[] = [
  { rel: 'src/a.ts', name: 'a.ts' },
  { rel: 'docs/Plans/2026-08-17.md', name: '2026-08-17.md' },
  { rel: 'package.json', name: 'package.json' },
]

describe('createFileIndex', () => {
  it('starts idle and empty; empty query always matches', () => {
    const idx = createFileIndex()
    expect(idx.status).toBe('idle')
    expect(idx.size()).toBe(0)
    expect(idx.hasMatch('')).toBe(true)
  })

  it('replace marks ready and matches case-insensitively on rel and name', () => {
    const idx = createFileIndex()
    idx.replace(ENTRIES)
    expect(idx.status).toBe('ready')
    expect(idx.size()).toBe(3)
    expect(idx.hasMatch('src')).toBe(true)
    expect(idx.hasMatch('a.ts')).toBe(true) // name match
    expect(idx.hasMatch('plans')).toBe(true) // rel match, case-insensitive
    expect(idx.hasMatch('PLANS')).toBe(true)
    expect(idx.hasMatch('opencode-ai/cli')).toBe(false)
    expect(idx.hasMatch('需求')).toBe(false)
  })

  it('merge appends and marks ready', () => {
    const idx = createFileIndex()
    expect(idx.status).toBe('idle')
    idx.merge([{ rel: 'src/a.ts', name: 'a.ts' }])
    expect(idx.status).toBe('ready')
    idx.merge([{ rel: 'README.md', name: 'README.md' }])
    expect(idx.size()).toBe(2)
    expect(idx.hasMatch('readme')).toBe(true)
  })

  it('merge with empty list keeps state unchanged', () => {
    const idx = createFileIndex()
    idx.merge([])
    expect(idx.status).toBe('idle')
    expect(idx.size()).toBe(0)
  })

  it('prune removes entries whose rel or name contains the query', () => {
    const idx = createFileIndex()
    idx.replace(ENTRIES)
    idx.prune('plans')
    expect(idx.hasMatch('plans')).toBe(false)
    expect(idx.hasMatch('src/a.ts')).toBe(true)
    expect(idx.hasMatch('package.json')).toBe(true)
    idx.prune('src')
    expect(idx.hasMatch('src/a.ts')).toBe(false)
    expect(idx.hasMatch('package.json')).toBe(true)
  })

  it('replace resets accumulated state', () => {
    const idx = createFileIndex()
    idx.merge([{ rel: 'old.md', name: 'old.md' }])
    idx.replace([{ rel: 'new.md', name: 'new.md' }])
    expect(idx.size()).toBe(1)
    expect(idx.hasMatch('old')).toBe(false)
    expect(idx.hasMatch('new')).toBe(true)
  })

  it('hasPathPrefix matches a directory prefix case-insensitively', () => {
    const idx = createFileIndex()
    idx.replace(ENTRIES)
    expect(idx.hasPathPrefix('src')).toBe(true) // rel 'src/a.ts' starts with 'src/'
    expect(idx.hasPathPrefix('docs')).toBe(true) // rel 'docs/Plans/...'
    expect(idx.hasPathPrefix('SRC')).toBe(true) // case-insensitive
    expect(idx.hasPathPrefix('package.json')).toBe(true) // exact file at root
    expect(idx.hasPathPrefix('scope')).toBe(false) // @scope/pkg 的 scope 不在工作区
    expect(idx.hasPathPrefix('doc')).toBe(false) // 前缀段需带分隔符（'docx' 不算 'doc'）
    expect(idx.hasPathPrefix('')).toBe(false) // query 以 / 开头（@/components）→ 恒拒绝
  })
})
