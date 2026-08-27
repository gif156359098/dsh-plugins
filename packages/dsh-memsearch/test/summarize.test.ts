import { describe, expect, it } from 'vitest'
import { detectDshCmd, resolveSummarizeMode } from '../src/summarize.js'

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

describe('detectDshCmd', () => {
  it('DSH_CLI 环境变量按空白拆分返回 argv 数组', () => {
    const prev = process.env.DSH_CLI
    process.env.DSH_CLI = 'node /x/dsh/bin.js --flag'
    try {
      expect(detectDshCmd()).toEqual(['node', '/x/dsh/bin.js', '--flag'])
    } finally {
      if (prev === undefined) delete process.env.DSH_CLI
      else process.env.DSH_CLI = prev
    }
  })
})
