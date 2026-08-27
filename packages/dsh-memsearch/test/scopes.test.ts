import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { homedir, tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { parseTomlStringArray, readGlobalScopes } from '../src/scopes.js'

const tmpDirs: string[] = []
function makeTmp(): string {
  const dir = mkdtempSync(join(tmpdir(), 'dsh-memsearch-scopes-'))
  tmpDirs.push(dir)
  return dir
}
afterEach(() => {
  for (const d of tmpDirs.splice(0)) rmSync(d, { recursive: true, force: true })
})

describe('parseTomlStringArray', () => {
  it('提取双引号字符串', () => {
    expect(parseTomlStringArray('["~/a", "b"]')).toEqual(['~/a', 'b'])
  })
  it('转义引号还原', () => {
    expect(parseTomlStringArray('["a\\"b", "c\\\\d"]')).toEqual(['a"b', 'c\\d'])
  })
  it('空数组', () => {
    expect(parseTomlStringArray('[]')).toEqual([])
  })
})

describe('readGlobalScopes', () => {
  it('单行 paths 解析 + ~ 展开', () => {
    const dir = makeTmp()
    const cfg = join(dir, 'config.toml')
    writeFileSync(
      cfg,
      [
        '[embedding]',
        'provider = "onnx"',
        '',
        '[[scopes]]',
        'name       = "personal"',
        'collection = "ms_personal"',
        'paths      = ["~/.memsearch/personal"]',
        'quota      = 2',
      ].join('\n'),
      'utf-8',
    )
    const scopes = readGlobalScopes(cfg)
    expect(scopes).toHaveLength(1)
    expect(scopes[0].name).toBe('personal')
    expect(scopes[0].paths).toEqual([join(homedir(), '.memsearch', 'personal')])
  })

  it('多行 paths 数组', () => {
    const dir = makeTmp()
    const cfg = join(dir, 'config.toml')
    writeFileSync(
      cfg,
      ['[[scopes]]', 'name = "team"', 'paths = [', '  "~/shared/a",', '  "~/shared/b",', ']'].join(
        '\n',
      ),
      'utf-8',
    )
    const scopes = readGlobalScopes(cfg)
    expect(scopes[0].paths).toEqual([
      join(homedir(), 'shared', 'a'),
      join(homedir(), 'shared', 'b'),
    ])
  })

  it('只读 scope（无 paths）保留名字、目录为空', () => {
    const dir = makeTmp()
    const cfg = join(dir, 'config.toml')
    writeFileSync(
      cfg,
      ['[[scopes]]', 'name = "team-knowledge"', 'collection = "team_chunks"', 'quota = 2'].join(
        '\n',
      ),
      'utf-8',
    )
    const scopes = readGlobalScopes(cfg)
    expect(scopes).toHaveLength(1)
    expect(scopes[0].name).toBe('team-knowledge')
    expect(scopes[0].paths).toEqual([])
  })

  it('多个 scope 依次解析', () => {
    const dir = makeTmp()
    const cfg = join(dir, 'config.toml')
    writeFileSync(
      cfg,
      [
        '[[scopes]]',
        'name = "a"',
        'paths = ["~/a"]',
        '[[scopes]]',
        'name = "b"',
        'paths = ["~/b"]',
      ].join('\n'),
      'utf-8',
    )
    const scopes = readGlobalScopes(cfg)
    expect(scopes.map((s) => s.name)).toEqual(['a', 'b'])
  })

  it('缺失/损坏文件返回空数组', () => {
    const dir = makeTmp()
    expect(readGlobalScopes(join(dir, 'missing.toml'))).toEqual([])
    const broken = join(dir, 'broken.toml')
    writeFileSync(broken, '[[scopes]\nname = "x"', 'utf-8')
    expect(readGlobalScopes(broken)).toEqual([])
  })

  it('无 scopes 段的配置返回空数组', () => {
    const dir = makeTmp()
    const cfg = join(dir, 'config.toml')
    writeFileSync(cfg, '[embedding]\nprovider = "onnx"\n', 'utf-8')
    expect(readGlobalScopes(cfg)).toEqual([])
  })
})
