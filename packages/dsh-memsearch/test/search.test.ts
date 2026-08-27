import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import {
  hasMemoryFiles,
  memsearchDirFor,
  milvusUriFlag,
  renderMemoryBlock,
  shellEscape,
} from '../src/search.js'

describe('shellEscape', () => {
  it('普通字符串原样返回', () => {
    expect(shellEscape('hello world')).toBe('hello world')
  })
  it('单引号被转义为引号拼接序列', () => {
    expect(shellEscape("it's")).toBe("it'\\''s")
  })
})

describe('milvusUriFlag', () => {
  it('空 uri 返回空串', () => {
    expect(milvusUriFlag('')).toBe('')
  })
  it('非空 uri 生成 CLI flag（含引号转义）', () => {
    expect(milvusUriFlag('http://localhost:19530')).toBe("--milvus-uri 'http://localhost:19530' ")
  })
})

describe('renderMemoryBlock', () => {
  it('渲染 marker + 编号列表，snippet 空白折叠', () => {
    const chunks = [
      { content: '  alpha\n  beta ', source: 'memory' },
      { content: 'gamma', source: '2026-08-01.md' },
    ]
    const block = renderMemoryBlock(chunks)
    expect(block).toContain('[memsearch] Memory available.')
    expect(block).toContain('1. [memory] alpha beta')
    expect(block).toContain('2. [2026-08-01.md] gamma')
  })
})

describe('memsearchDirFor / hasMemoryFiles', () => {
  it('MEMSEARCH_DIR 优先', () => {
    const prev = process.env.MEMSEARCH_DIR
    process.env.MEMSEARCH_DIR = '/global/mem'
    try {
      expect(memsearchDirFor('/proj')).toBe('/global/mem')
    } finally {
      if (prev === undefined) delete process.env.MEMSEARCH_DIR
      else process.env.MEMSEARCH_DIR = prev
    }
  })
  it('无 env 时用 <project>/.memsearch', () => {
    const prev = process.env.MEMSEARCH_DIR
    delete process.env.MEMSEARCH_DIR
    try {
      // 期望值用 join 计算以兼容 Windows 分隔符（POSIX 上仍为 '/proj/.memsearch'）
      expect(memsearchDirFor('/proj')).toBe(join('/proj', '.memsearch'))
    } finally {
      if (prev !== undefined) process.env.MEMSEARCH_DIR = prev
    }
  })
  it('无记忆目录或空目录返回 false', () => {
    expect(hasMemoryFiles('C:/definitely/not/exist-xyz')).toBe(false)
  })
})
