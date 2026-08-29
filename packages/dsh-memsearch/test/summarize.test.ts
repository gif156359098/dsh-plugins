import { describe, expect, it } from 'vitest'
import {
  detectDshCmd,
  loadHeadlessSlimPatch,
  pickWindowsCmdPath,
  resolveSummarizeMode,
  trimForSummary,
} from '../src/summarize.js'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const PLUGIN_DIR = join(dirname(fileURLToPath(import.meta.url)), '..')

describe('resolveSummarizeMode', () => {
  const base = { summarizeMode: undefined, summarizeProvider: undefined, summarizeModel: undefined }

  it('显式 custom-llm 直接采用', () => {
    const r = resolveSummarizeMode('memsearch', { ...base, summarizeMode: 'custom-llm' }, {})
    expect(r.mode).toBe('custom-llm')
  })

  it('显式 dsh-headless 直接采用', () => {
    const r = resolveSummarizeMode('memsearch', { ...base, summarizeMode: 'dsh-headless' }, {})
    expect(r.mode).toBe('dsh-headless')
  })

  it('未知显式模式按 auto 处理并 warn', () => {
    const warns: string[] = []
    const r = resolveSummarizeMode(
      'memsearch',
      { ...base, summarizeMode: 'bogus' as never },
      {},
      { warn: (m: string) => warns.push(m) },
    )
    expect(r.mode).toBe('dsh-headless')
    // unknown 模式本身 warn 一次；auto 分支读 config 失败（本机无 bash）还会再 warn 一次，
    // 故按内容断言而非精确次数
    expect(warns.some((m) => m.includes('unknown summarizeMode'))).toBe(true)
  })
})

describe('pickWindowsCmdPath', () => {
  const SHIM = (js: string): string =>
    '@ECHO off\r\n:start\r\nIF EXIST "%dp0%\\node.exe" (\r\n  SET "_prog=%dp0%\\node.exe"\r\n) ELSE (\r\n  SET "_prog=node"\r\n)\r\n' +
    `"%_prog%"  "%dp0%\\${js}" %*\r\n`

  it('npm shim 场景：无扩展名在前、.cmd 在后，解析 .cmd 为 node 直启', () => {
    // 真实 npm 全局 bin 目录无 node.exe（_prog 回退 PATH 的 node）
    const exists = (p: string): boolean => p === 'C:\\npm\\dsh' || p === 'C:\\npm\\dsh.cmd'
    const r = pickWindowsCmdPath(['C:\\npm\\dsh', 'C:\\npm\\dsh.cmd'], exists, () =>
      SHIM('node_modules\\@deepseek-ai\\dsh\\lib\\bin.js'),
    )
    expect(r).toEqual(['node', 'C:\\npm\\node_modules\\@deepseek-ai\\dsh\\lib\\bin.js'])
  })
  it('shim 同目录存在 node.exe 时优先使用', () => {
    const exists = (p: string): boolean => p === 'C:\\npm\\dsh.cmd' || p === 'C:\\npm\\node.exe'
    const r = pickWindowsCmdPath(['C:\\npm\\dsh.cmd'], exists, () =>
      SHIM('node_modules\\@deepseek-ai\\dsh\\lib\\bin.js'),
    )
    expect(r).toEqual([
      'C:\\npm\\node.exe',
      'C:\\npm\\node_modules\\@deepseek-ai\\dsh\\lib\\bin.js',
    ])
  })
  it('.exe 直接返回', () => {
    expect(pickWindowsCmdPath(['C:\\bin\\dsh.exe'], () => true)).toEqual(['C:\\bin\\dsh.exe'])
  })
  it('只有无扩展名 shim 时补全同目录 .cmd 并解析', () => {
    const r = pickWindowsCmdPath(
      ['C:\\npm\\dsh'],
      (p) => p.endsWith('.cmd'),
      () => SHIM('node_modules\\@deepseek-ai\\dsh\\lib\\bin.js'),
    )
    expect(r).toEqual(['node', 'C:\\npm\\node_modules\\@deepseek-ai\\dsh\\lib\\bin.js'])
  })
  it('.ps1 跳过且无 .cmd/.exe 可补时返回 null', () => {
    expect(pickWindowsCmdPath(['C:\\npm\\dsh.ps1'], () => false)).toBeNull()
  })
  it('shim 内容无 node 目标时返回 null（不落 cmd /c 兜底）', () => {
    expect(
      pickWindowsCmdPath(
        ['C:\\npm\\dsh.cmd'],
        () => true,
        () => 'echo hello',
      ),
    ).toBeNull()
  })
})

describe('loadHeadlessSlimPatch', () => {
  it('模板覆盖 session-persistence-jsonl 的 root 为指定临时目录', () => {
    const patch = loadHeadlessSlimPatch(PLUGIN_DIR, '/tmp/dsh-summarize-abc123')
    expect(patch).toContain('- id: session-persistence-jsonl')
    expect(patch).toContain('root: "/tmp/dsh-summarize-abc123"')
    expect(patch).not.toContain('__SESSION_ROOT__')
  })

  it('Windows 反斜杠路径以 JSON 双引号形式嵌入（YAML 安全）', () => {
    const patch = loadHeadlessSlimPatch(PLUGIN_DIR, 'C:/Users/tester\\AppData\\Local\\Temp\\x')
    expect(patch).toContain('root: "C:/Users/tester\\\\AppData\\\\Local\\\\Temp\\\\x"')
  })

  it('瘦身清单包含关键禁用条目（工具/标题/MCP/系统提示清空）', () => {
    const patch = loadHeadlessSlimPatch(PLUGIN_DIR, 'C:/tmp/x')
    for (const id of [
      'session-title-llm',
      'tool-fs',
      'tool-subagent',
      'tool-web',
      'skill',
      'agent-instructions',
      'mcp-filesystem',
      'compaction-basic',
    ]) {
      expect(patch).toContain(`- id: ${id}\n  disabled: true`)
    }
    expect(patch).toContain('includeHarnessIdentity: false')
    expect(patch).toContain('includeRuntimeContext: false')
  })

  it('模板缺失时回退到仅 root 隔离', () => {
    const patch = loadHeadlessSlimPatch(join(PLUGIN_DIR, 'no-such-dir'), 'C:/tmp/x')
    expect(patch).toContain('- id: session-persistence-jsonl')
    expect(patch).toContain('root: "C:/tmp/x"')
    expect(patch).not.toContain('disabled: true')
  })
})

describe('trimForSummary', () => {
  it('截断到摘要输入上限，避免把完整 capture 发给子代理', () => {
    const long = 'x'.repeat(6000)
    const trimmed = trimForSummary(long)
    expect(trimmed).toHaveLength(3000)
    expect(trimmed).toBe('x'.repeat(3000))
  })
})

describe('detectDshCmd', () => {
  it('DSH_CLI 环境变量按空白拆分返回 argv 数组（PATH 无 dsh 时）', () => {
    const prevPath = process.env.PATH
    const prevCli = process.env.DSH_CLI
    process.env.DSH_CLI = 'node /x/dsh/bin.js --flag'
    // PATH 剥离到不含 dsh 的目录：Windows 保留 System32（where.exe 自身依赖其运行），
    // 否则 where.exe 会命中真实安装的 dsh（如 npm 全局 shim）
    process.env.PATH = process.platform === 'win32' ? 'C:\\Windows\\System32' : '/usr/bin'
    try {
      expect(detectDshCmd()).toEqual(['node', '/x/dsh/bin.js', '--flag'])
    } finally {
      if (prevPath === undefined) delete process.env.PATH
      else process.env.PATH = prevPath
      if (prevCli === undefined) delete process.env.DSH_CLI
      else process.env.DSH_CLI = prevCli
    }
  })
})
