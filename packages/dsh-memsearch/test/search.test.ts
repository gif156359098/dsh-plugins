import { createHash } from 'node:crypto'
import { join, resolve } from 'node:path'
import { describe, expect, it } from 'vitest'
import { memsearchArgv } from '../src/cli.js'
import {
  deriveCollection,
  filterChunks,
  hasMemoryFiles,
  latestMemoryFileMtime,
  memsearchDirFor,
  renderMemoryBlock,
} from '../src/search.js'

describe('memsearchArgv', () => {
  it('单命令原样', () => {
    expect(memsearchArgv('memsearch')).toEqual(['memsearch'])
  })
  it('uvx fallback 多词切分', () => {
    expect(memsearchArgv('uvx --from memsearch[onnx] memsearch')).toEqual([
      'uvx',
      '--from',
      'memsearch[onnx]',
      'memsearch',
    ])
  })
  it('完整路径保留', () => {
    expect(memsearchArgv('C:/Users/tester\\.local\\bin\\memsearch.exe')).toEqual([
      'C:/Users/tester\\.local\\bin\\memsearch.exe',
    ])
  })
})

describe('deriveCollection', () => {
  it('格式 ms_<sanitized>_<8位hash> 且确定性', () => {
    const a = deriveCollection('/home/user/my-app')
    const b = deriveCollection('/home/user/my-app')
    expect(a).toBe(b)
    expect(a).toMatch(/^ms_my_app_[0-9a-f]{8}$/)
  })
  it('sanitize：小写、非字母数字转下划线、折叠、去首尾', () => {
    expect(deriveCollection('/My  App__Test!!')).toMatch(/^ms_my_app_test_[0-9a-f]{8}$/)
  })
  it('与 scripts/derive-collection.sh 同算法（resolve 后 sha256 前 8 位）', () => {
    // 期望值基于 resolve 结果计算，兼容 Windows 盘符路径（POSIX 上仍为 '/home/user/my-app'）
    const abs = resolve('/home/user/my-app')
    const hash = createHash('sha256').update(abs).digest('hex').slice(0, 8)
    expect(deriveCollection('/home/user/my-app')).toBe(`ms_my_app_${hash}`)
  })
  it('override 直接返回', () => {
    expect(deriveCollection('/x', 'ms_custom_abc12345')).toBe('ms_custom_abc12345')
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

  it('snippet 截断到 INJECT_SNIPPET_CHARS', () => {
    const long = 'x'.repeat(200)
    const block = renderMemoryBlock([{ content: long, source: 'memory' }])
    expect(block).toContain('x'.repeat(120))
    expect(block).not.toContain('x'.repeat(121))
  })
})

describe('filterChunks', () => {
  it('低分 chunk 被过滤，空内容剔除', () => {
    const chunks = [
      { content: 'good', score: 0.5 },
      { content: 'bad', score: 0.01 },
      { content: '   ', score: 0.9 },
    ]
    expect(filterChunks(chunks)).toEqual([{ content: 'good', score: 0.5 }])
  })

  it('chunk_hash 相同去重，内容相同也去重（无 hash 时）', () => {
    expect(
      filterChunks([
        { content: 'a', chunkHash: 'h1' },
        { content: 'a2', chunkHash: 'h1' },
        { content: '  b \n ', source: 'x' },
        { content: 'b', source: 'y' },
      ]),
    ).toEqual([
      { content: 'a', chunkHash: 'h1' },
      { content: '  b \n ', source: 'x' },
    ])
  })

  it('无 score 字段的旧 CLI 结果不过滤并限制 top-k', () => {
    const chunks = [{ content: 'a' }, { content: 'b' }, { content: 'c' }, { content: 'd' }]
    expect(filterChunks(chunks).map((c) => c.content)).toEqual(['a', 'b', 'c'])
  })
})

describe('latestMemoryFileMtime', () => {
  it('目录不存在返回 null', () => {
    expect(latestMemoryFileMtime('C:/definitely/not/exist-xyz')).toBeNull()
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
