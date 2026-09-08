// test/version.test.ts —— DSH 安装版本解析（version.ts）：argv 识别、包根提取、
// 读盘校验（name === @deepseek-ai/dsh）、resolve 回退。
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { dshRootFromEntry, readDshVersionFromFile, resolveDshVersion } from '../src/version'

const WIN_ENTRY =
  'C:/Users/tester\\AppData\\Roaming\\npm\\node_modules\\@deepseek-ai\\dsh\\lib\\bin.js'
const WIN_ROOT = 'C:/Users/tester\\AppData\\Roaming\\npm\\node_modules\\@deepseek-ai\\dsh'

describe('dshRootFromEntry', () => {
  it('Windows 反斜杠入口命中并返回包根', () => {
    expect(dshRootFromEntry(WIN_ENTRY)).toBe(WIN_ROOT)
  })

  it('正斜杠入口命中', () => {
    expect(dshRootFromEntry('/usr/lib/node_modules/@deepseek-ai/dsh/lib/bin.js')).toBe(
      '/usr/lib/node_modules/@deepseek-ai/dsh',
    )
  })

  it('大小写不敏感（Windows 风格路径）', () => {
    expect(dshRootFromEntry(WIN_ENTRY.toUpperCase())).toBe(WIN_ROOT.toUpperCase())
  })

  it('带引号包裹（shim 变体）仍命中', () => {
    expect(dshRootFromEntry('"' + WIN_ENTRY + '"')).toBe(WIN_ROOT)
  })

  it('非 dsh 包路径返回 null', () => {
    expect(dshRootFromEntry('C:\\Program Files\\nodejs\\node.exe')).toBeNull()
    expect(dshRootFromEntry('')).toBeNull()
    expect(dshRootFromEntry(undefined as unknown as string)).toBeNull()
  })

  it('dsh-* 子包（含 @deepseek-ai/dsh 前缀）不误判', () => {
    expect(
      dshRootFromEntry('...\\node_modules\\@deepseek-ai\\dsh-mcp-client\\lib\\client.js'),
    ).toBeNull()
    expect(dshRootFromEntry('...\\@deepseek-ai\\dsh-util\\index.js')).toBeNull()
  })

  it('非 lib/包根 .js 形态不命中', () => {
    expect(dshRootFromEntry('C:\\x\\node_modules\\@deepseek-ai\\dsh\\lib\\bin.cjs')).toBeNull()
    expect(dshRootFromEntry('C:\\x\\node_modules\\@deepseek-ai\\dsh\\src\\index.ts')).toBeNull()
  })
})

describe('readDshVersionFromFile', () => {
  let dir: string
  beforeEach(async () => {
    dir = await mkdtemp(join(tmpdir(), 'dsh-version-test-'))
  })
  afterEach(async () => {
    await rm(dir, { recursive: true, force: true })
  })

  it('name 正确时返回 version', async () => {
    const file = join(dir, 'package.json')
    await writeFile(file, JSON.stringify({ name: '@deepseek-ai/dsh', version: '0.1.3-alpha.2' }))
    expect(await readDshVersionFromFile(file)).toBe('0.1.3-alpha.2')
  })

  it('非 dsh 包名返回 null', async () => {
    const file = join(dir, 'package.json')
    await writeFile(file, JSON.stringify({ name: '@deepseek-ai/dsh-settings', version: '1.0.0' }))
    expect(await readDshVersionFromFile(file)).toBeNull()
  })

  it('缺失字段 / 损坏 JSON 返回 null', async () => {
    const file = join(dir, 'package.json')
    await writeFile(file, JSON.stringify({ name: '@deepseek-ai/dsh' }))
    expect(await readDshVersionFromFile(file)).toBeNull()
    await writeFile(file, '{not json')
    expect(await readDshVersionFromFile(file)).toBeNull()
    expect(await readDshVersionFromFile(join(dir, 'missing.json'))).toBeNull()
  })
})

describe('resolveDshVersion', () => {
  it('argv 命中包根并读取 package.json', async () => {
    const readManifest = vi.fn().mockResolvedValue('0.1.3-alpha.2')
    const v = await resolveDshVersion({ argv: ['node', WIN_ENTRY], readManifest })
    expect(v).toBe('0.1.3-alpha.2')
    expect(readManifest).toHaveBeenCalledWith(join(WIN_ROOT, 'package.json'))
  })

  it('argv 未命中时回退 resolve 兜底', async () => {
    const readManifest = vi.fn().mockResolvedValue('0.1.2-alpha.4')
    const v = await resolveDshVersion({
      argv: ['node'],
      resolve: () => 'C:/x/@deepseek-ai/dsh/package.json',
      readManifest,
    })
    expect(v).toBe('0.1.2-alpha.4')
  })

  it('argv 命中但包读取失败 → 继续走 resolve 兜底', async () => {
    const readManifest = vi.fn().mockResolvedValue(null)
    const v = await resolveDshVersion({
      argv: ['node', WIN_ENTRY],
      resolve: () => 'C:/x/@deepseek-ai/dsh/package.json',
      readManifest,
    })
    expect(v).toBeNull()
    expect(readManifest).toHaveBeenCalledTimes(2)
  })

  it('全部候选失败返回 null', async () => {
    const v = await resolveDshVersion({ argv: ['node'] })
    expect(v).toBeNull()
  })
})
