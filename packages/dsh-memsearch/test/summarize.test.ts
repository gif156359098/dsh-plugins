import { describe, expect, it } from 'vitest'
import { detectDshCmd, pickWindowsCmdPath, resolveSummarizeMode } from '../src/summarize.js'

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
