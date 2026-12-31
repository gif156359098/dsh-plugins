import { existsSync, mkdirSync, readFileSync, rmSync, truncateSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { describe, expect, it } from 'vitest'
import type { ToolDefinition } from '@deepseek-ai/dsh-tools'
import type { Outcome } from '../src/types.js'
import { createFileTools } from '../src/tools/file.js'
import { createResultTools } from '../src/tools/result.js'
import {
  createMockRuntime,
  fakeExec,
  makeTempDir,
  type MockRuntime,
} from './helpers/mock-runtime.js'

type AnyOutcome = Outcome<Record<string, unknown>>

function toolOf(tools: ToolDefinition[], name: string): ToolDefinition {
  const tool = tools.find((item) => item.name === name)
  if (tool === undefined) throw new Error(`tool not found: ${name}`)
  return tool
}

async function run(
  tool: ToolDefinition,
  args: Record<string, unknown>,
  exec: unknown = fakeExec(),
): Promise<AnyOutcome> {
  const execute = tool.execute as unknown as (a: unknown, e: unknown) => Promise<AnyOutcome>
  return execute(args, exec)
}

function okData(outcome: AnyOutcome): Record<string, unknown> {
  if (outcome.ok !== true) throw new Error(`expected ok outcome, got ${JSON.stringify(outcome)}`)
  return outcome.data
}

function errorCode(outcome: AnyOutcome): string {
  if (outcome.ok !== false)
    throw new Error(`expected failed outcome, got ${JSON.stringify(outcome)}`)
  return outcome.error.code
}

function setup(): { cwd: string; rt: MockRuntime; tools: ToolDefinition[] } {
  const cwd = makeTempDir('dsh-fastsh-fs-')
  mkdirSync(path.join(cwd, 'src'), { recursive: true })
  writeFileSync(path.join(cwd, 'a.txt'), 'alpha\nbeta\ngamma\ndelta\n')
  writeFileSync(
    path.join(cwd, 'src', 'one.ts'),
    'export const alpha = 1\n// needle here\nconst beta = 2\n',
  )
  writeFileSync(path.join(cwd, 'src', 'two.ts'), 'export const gamma = 3\n// NEEDLE too\n')
  const rt = createMockRuntime({ cwd, resultsRoot: makeTempDir('dsh-fastsh-res-') })
  return { cwd, rt, tools: createFileTools(rt) }
}

describe('fastfs_read', () => {
  it('按行范围读取并返回行号、总数、etag 与截断标记，不调用 FastSH 二次读盘', async () => {
    const { tools, rt } = setup()
    const data = okData(
      await run(toolOf(tools, 'fastfs_read'), { path: 'a.txt', startLine: 2, maxLines: 2 }),
    )
    expect(data.path).toBe('a.txt')
    expect(data.startLine).toBe(2)
    expect(data.endLine).toBe(3)
    expect(data.totalLines).toBe(4)
    expect(data.lines).toEqual([
      { line: 2, text: 'beta' },
      { line: 3, text: 'gamma' },
    ])
    expect(data.truncated).toBe(true)
    expect(String(data.etag)).toHaveLength(64)
    expect(data.outline).toBeNull()
    expect(rt.calls).toHaveLength(0)
  })

  it('范围超过文件末尾时按实际行数返回且 truncated=false', async () => {
    const { tools, rt } = setup()
    const data = okData(
      await run(toolOf(tools, 'fastfs_read'), { path: 'a.txt', startLine: 3, maxLines: 10 }),
    )
    expect(data.lines).toEqual([
      { line: 3, text: 'gamma' },
      { line: 4, text: 'delta' },
    ])
    expect(data.endLine).toBe(4)
    expect(data.truncated).toBe(false)
    expect(rt.calls).toHaveLength(0)
  })

  it('默认读取全部内容时 truncated=false', async () => {
    const { tools } = setup()
    const data = okData(await run(toolOf(tools, 'fastfs_read'), { path: 'a.txt' }))
    expect(data.lines).toHaveLength(4)
    expect(data.truncated).toBe(false)
  })

  it('outline 模式返回符号大纲', async () => {
    const { tools } = setup()
    const data = okData(
      await run(toolOf(tools, 'fastfs_read'), { path: 'src/one.ts', outline: true }),
    )
    expect(String(data.outline)).toContain('alpha')
    expect(data.lines).toEqual([])
    expect(data.totalLines).toBe(3)
  })

  it('缺文件返回 E_NOT_FOUND，工作区外返回 E_PATH_OUTSIDE_WORKSPACE，目录返回 E_INVALID_ARGS', async () => {
    const { tools } = setup()
    const tool = toolOf(tools, 'fastfs_read')
    expect(errorCode(await run(tool, { path: 'missing.txt' }))).toBe('E_NOT_FOUND')
    expect(errorCode(await run(tool, { path: '../outside.txt' }))).toBe('E_PATH_OUTSIDE_WORKSPACE')
    expect(errorCode(await run(tool, { path: 'src' }))).toBe('E_INVALID_ARGS')
  })
})

describe('fastfs_grep / fastfs_glob / fastfs_stat', () => {
  it('grep 返回结构化匹配与相对路径', async () => {
    const { tools } = setup()
    const data = okData(
      await run(toolOf(tools, 'fastfs_grep'), { pattern: 'needle', ignoreCase: true }),
    )
    const matches = data.matches as Array<Record<string, unknown>>
    expect(data.count).toBe(2)
    expect(matches.map((m) => `${m.file}:${m.line}`).sort()).toEqual([
      'src/one.ts:2',
      'src/two.ts:2',
    ])
    expect(matches.find((m) => m.file === 'src/one.ts')?.text).toBe('// needle here')
    expect(data.truncated).toBe(false)
  })

  it('grep 支持 maxResults 截断、glob 过滤与 fixedStrings', async () => {
    const { tools } = setup()
    const tool = toolOf(tools, 'fastfs_grep')
    const limited = okData(await run(tool, { pattern: 'needle', ignoreCase: true, maxResults: 1 }))
    expect(limited.count).toBe(1)
    expect(limited.truncated).toBe(true)
    const filtered = okData(await run(tool, { pattern: 'needle', ignoreCase: true, glob: '*.ts' }))
    expect(filtered.count).toBe(2)
    const fixed = okData(await run(tool, { pattern: 'needle here', fixedStrings: true }))
    expect(fixed.count).toBe(1)
  })

  it('glob 返回相对 cwd 的文件列表', async () => {
    const { tools } = setup()
    const data = okData(await run(toolOf(tools, 'fastfs_glob'), { pattern: '*.ts' }))
    expect(data.files).toEqual(['src/one.ts', 'src/two.ts'])
    expect(data.count).toBe(2)
    expect(data.truncated).toBe(false)
  })

  it('stat 返回文件大小、etag 与不存在状态', async () => {
    const { tools } = setup()
    const tool = toolOf(tools, 'fastfs_stat')
    const exists = okData(await run(tool, { path: 'a.txt' }))
    expect(exists.exists).toBe(true)
    expect(exists.kind).toBe('file')
    expect(exists.size).toBe(23)
    expect(String(exists.etag)).toHaveLength(64)
    const missing = okData(await run(tool, { path: 'nope.txt' }))
    expect(missing.exists).toBe(false)
    expect(missing.etag).toBeNull()
  })

  it('stat 对超过哈希上限的大文件跳过 etag', async () => {
    const { cwd, tools } = setup()
    try {
      const big = path.join(cwd, 'big.bin')
      writeFileSync(big, '')
      truncateSync(big, 64 * 1024 * 1024 + 1)
      const data = okData(await run(toolOf(tools, 'fastfs_stat'), { path: 'big.bin' }))
      expect(data.kind).toBe('file')
      expect(data.size).toBe(64 * 1024 * 1024 + 1)
      expect(data.etag).toBeNull()
    } finally {
      rmSync(cwd, { recursive: true, force: true })
    }
  })
})

describe('fastfs_write / fastfs_edit / fastfs_patch', () => {
  it('write 创建新文件并返回 etag；dryRun 不落盘', async () => {
    const { cwd, tools } = setup()
    const tool = toolOf(tools, 'fastfs_write')
    const dry = okData(await run(tool, { path: 'new.txt', content: 'hello\n', dryRun: true }))
    expect(dry.dryRun).toBe(true)
    expect(dry.created).toBe(true)
    expect(existsSync(path.join(cwd, 'new.txt'))).toBe(false)
    const data = okData(await run(tool, { path: 'new.txt', content: 'hello\n' }))
    expect(data.created).toBe(true)
    expect(data.lines).toBe(1)
    expect(readFileSync(path.join(cwd, 'new.txt'), 'utf8')).toBe('hello\n')
    expect(data.etag).toBe(dry.etag)
  })

  it('write 的 expectedEtag 不匹配返回 E_ETAG_CONFLICT', async () => {
    const { cwd, tools } = setup()
    const outcome = await run(toolOf(tools, 'fastfs_write'), {
      path: 'a.txt',
      content: 'x',
      expectedEtag: 'deadbeef',
    })
    expect(errorCode(outcome)).toBe('E_ETAG_CONFLICT')
    expect(readFileSync(path.join(cwd, 'a.txt'), 'utf8')).toContain('alpha')
  })

  it('read-only 模式拒绝写入/编辑/补丁', async () => {
    const { rt, tools } = setup()
    rt.setMode('read-only')
    expect(
      errorCode(await run(toolOf(tools, 'fastfs_write'), { path: 'a.txt', content: 'x' })),
    ).toBe('E_SANDBOX_READ_ONLY')
    expect(
      errorCode(
        await run(toolOf(tools, 'fastfs_edit'), {
          path: 'a.txt',
          edits: [{ oldText: 'alpha', newText: 'A' }],
        }),
      ),
    ).toBe('E_SANDBOX_READ_ONLY')
    expect(
      errorCode(
        await run(toolOf(tools, 'fastfs_patch'), { files: [{ path: 'a.txt', delete: true }] }),
      ),
    ).toBe('E_SANDBOX_READ_ONLY')
  })

  it('edit 精确替换；多次匹配或不匹配返回 E_PATCH_MISMATCH；replaceAll 生效', async () => {
    const { cwd, tools } = setup()
    writeFileSync(path.join(cwd, 'dup.txt'), 'x x x')
    const tool = toolOf(tools, 'fastfs_edit')
    expect(
      errorCode(await run(tool, { path: 'dup.txt', edits: [{ oldText: 'x', newText: 'y' }] })),
    ).toBe('E_PATCH_MISMATCH')
    expect(
      errorCode(await run(tool, { path: 'dup.txt', edits: [{ oldText: 'zzz', newText: 'y' }] })),
    ).toBe('E_PATCH_MISMATCH')
    expect(readFileSync(path.join(cwd, 'dup.txt'), 'utf8')).toBe('x x x')
    const dry = okData(
      await run(tool, {
        path: 'dup.txt',
        edits: [{ oldText: 'x', newText: 'y', replaceAll: true }],
        dryRun: true,
      }),
    )
    expect(dry.applied).toBe(3)
    expect(readFileSync(path.join(cwd, 'dup.txt'), 'utf8')).toBe('x x x')
    const data = okData(
      await run(tool, {
        path: 'dup.txt',
        edits: [{ oldText: 'x', newText: 'y', replaceAll: true }],
      }),
    )
    expect(data.applied).toBe(3)
    expect(readFileSync(path.join(cwd, 'dup.txt'), 'utf8')).toBe('y y y')
  })

  it('patch 全有或全无：任一文件校验失败则其他文件不落盘', async () => {
    const { cwd, tools } = setup()
    const tool = toolOf(tools, 'fastfs_patch')
    const outcome = await run(tool, {
      files: [
        { path: 'p1.txt', content: 'one' },
        { path: 'a.txt', edits: [{ oldText: 'not-there', newText: 'x' }] },
      ],
    })
    expect(errorCode(outcome)).toBe('E_PATCH_MISMATCH')
    expect(existsSync(path.join(cwd, 'p1.txt'))).toBe(false)
    expect(readFileSync(path.join(cwd, 'a.txt'), 'utf8')).toContain('alpha')
  })

  it('patch 支持 create/update/delete 与 dryRun 报告', async () => {
    const { cwd, tools } = setup()
    const tool = toolOf(tools, 'fastfs_patch')
    const files = [
      { path: 'created.txt', content: 'new' },
      { path: 'a.txt', edits: [{ oldText: 'beta', newText: 'BETA' }] },
      { path: 'src/two.ts', delete: true },
    ]
    const dry = okData(await run(tool, { files, dryRun: true }))
    expect(dry.dryRun).toBe(true)
    expect((dry.files as Array<Record<string, unknown>>).map((f) => f.action)).toEqual([
      'create',
      'update',
      'delete',
    ])
    expect(existsSync(path.join(cwd, 'created.txt'))).toBe(false)
    const data = okData(await run(tool, { files }))
    expect(data.dryRun).toBe(false)
    expect(readFileSync(path.join(cwd, 'created.txt'), 'utf8')).toBe('new')
    expect(readFileSync(path.join(cwd, 'a.txt'), 'utf8')).toContain('BETA')
    expect(existsSync(path.join(cwd, 'src', 'two.ts'))).toBe(false)
  })

  it('patch 每个条目只能指定一种动作，expectedEtag 冲突整批拒绝', async () => {
    const { tools } = setup()
    const tool = toolOf(tools, 'fastfs_patch')
    expect(
      errorCode(await run(tool, { files: [{ path: 'a.txt', content: 'x', delete: true }] })),
    ).toBe('E_INVALID_ARGS')
    expect(
      errorCode(await run(tool, { files: [{ path: 'a.txt', content: 'x', expectedEtag: 'bad' }] })),
    ).toBe('E_ETAG_CONFLICT')
  })
})

describe('result tools', () => {
  it('put → page → get → release 全链路与跨会话隔离', async () => {
    const cwd = makeTempDir('dsh-fastsh-res-tools-')
    const rt = createMockRuntime({ cwd, resultsRoot: makeTempDir('dsh-fastsh-res-') })
    const tools = createResultTools(rt)
    const put = okData(await run(toolOf(tools, 'result_put'), { content: 'a\nb\nc\nd' }))
    const handle = String(put.handle)
    expect(handle).toMatch(/^res_[0-9a-f]{16}$/)
    const page = okData(
      await run(toolOf(tools, 'result_page'), { handle, offsetLine: 1, limitLines: 2 }),
    )
    expect(page.text).toBe('b\nc')
    expect(page.hasMore).toBe(true)
    expect(page.nextOffsetLine).toBe(3)
    const filtered = okData(
      await run(toolOf(tools, 'result_page'), { handle, filterRegex: '^[ac]$' }),
    )
    expect(filtered.matchCount).toBe(2)
    expect(filtered.text).toBe('a\nc')
    const got = okData(await run(toolOf(tools, 'result_get'), { handle }))
    expect(got.content).toBe('a\nb\nc\nd')
    const otherSession = {
      ...(fakeExec() as unknown as Record<string, unknown>),
      agent: { id: 'session-2', session: { id: 'session-2', header: { cwd } } },
    }
    expect(errorCode(await run(toolOf(tools, 'result_get'), { handle }, otherSession))).toBe(
      'E_NOT_FOUND',
    )
    const released = okData(await run(toolOf(tools, 'result_release'), { handles: [handle] }))
    expect(released.released).toEqual([handle])
    expect(released.missing).toEqual([])
    expect(errorCode(await run(toolOf(tools, 'result_get'), { handle }))).toBe('E_NOT_FOUND')
  })
})
