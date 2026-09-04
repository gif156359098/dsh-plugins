import { describe, expect, it } from 'vitest'
import {
  detectDshCmd,
  detectUserLanguage,
  languageDirective,
  loadHeadlessSlimPatch,
  pickWindowsCmdPath,
  resolveSummarizeMode,
  summarizeTurn,
  trimForSummary,
  type LlmLike,
} from '../src/summarize.js'
import { normalizeSummarizeMode } from '../src/model.js'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const PLUGIN_DIR = join(dirname(fileURLToPath(import.meta.url)), '..')

describe('normalizeSummarizeMode', () => {
  it('新枚举原样保留', () => {
    expect(normalizeSummarizeMode('memsearch-local')).toBe('memsearch-local')
    expect(normalizeSummarizeMode('dsh-default')).toBe('dsh-default')
    expect(normalizeSummarizeMode('dsh-model')).toBe('dsh-model')
  })

  it('旧值映射到新枚举（auto/dsh-headless → dsh-default；custom-llm → memsearch-local）', () => {
    expect(normalizeSummarizeMode('auto')).toBe('dsh-default')
    expect(normalizeSummarizeMode('dsh-headless')).toBe('dsh-default')
    expect(normalizeSummarizeMode('custom-llm')).toBe('memsearch-local')
  })

  it('未知值回退 dsh-default', () => {
    expect(normalizeSummarizeMode('bogus')).toBe('dsh-default')
    expect(normalizeSummarizeMode(undefined)).toBe('dsh-default')
    expect(normalizeSummarizeMode(null)).toBe('dsh-default')
  })
})

describe('resolveSummarizeMode', () => {
  const base = { summarizeMode: undefined, summarizeProvider: undefined, summarizeModel: undefined }

  it('显式 memsearch-local 直接采用', () => {
    const r = resolveSummarizeMode({ ...base, summarizeMode: 'memsearch-local' })
    expect(r.mode).toBe('memsearch-local')
  })

  it('显式 dsh-default 直接采用', () => {
    const r = resolveSummarizeMode({ ...base, summarizeMode: 'dsh-default' })
    expect(r.mode).toBe('dsh-default')
  })

  it('dsh-model 缺 provider/model 时回退 dsh-default 并 warn', () => {
    const warns: string[] = []
    const r = resolveSummarizeMode(
      { ...base, summarizeMode: 'dsh-model' },
      { warn: (m: string) => warns.push(m) },
    )
    expect(r.mode).toBe('dsh-default')
    expect(warns.some((m) => m.includes('requires provider and model'))).toBe(true)
  })

  it('dsh-model 带 provider/model 时返回路由', () => {
    const r = resolveSummarizeMode({
      ...base,
      summarizeMode: 'dsh-model',
      summarizeProvider: 'deepseek-official',
      summarizeModel: 'deepseek-v4-pro',
    })
    expect(r).toEqual({
      mode: 'dsh-model',
      provider: 'deepseek-official',
      model: 'deepseek-v4-pro',
    })
  })

  it('缺省模式按 dsh-default 兜底', () => {
    const r = resolveSummarizeMode(base)
    expect(r.mode).toBe('dsh-default')
  })
})

describe('detectUserLanguage', () => {
  it('中文 [User] 文本判定为 zh（纯中文）', () => {
    expect(detectUserLanguage('[User]: 帮我配置一下记忆搜索插件\n[Assistant]: 好的')).toBe('zh')
  })

  it('中文为主、夹杂代码/英文术语仍判定 zh', () => {
    expect(detectUserLanguage('[User]: 把 summarize.ts 的 LLM 调用改成流式')).toBe('zh')
  })

  it('英文 [User] 文本判定为 en', () => {
    expect(detectUserLanguage('[User]: Please refactor the API client\n[Assistant]: Done')).toBe(
      'en',
    )
  })

  it('无 [User] 行时返回 other', () => {
    expect(detectUserLanguage('[Assistant]: 你好')).toBe('other')
    expect(detectUserLanguage('')).toBe('other')
  })
})

describe('languageDirective', () => {
  it('zh 生成硬性中文指令（禁止英文）', () => {
    const d = languageDirective('zh')
    expect(d).toContain('Simplified Chinese')
    expect(d).toContain('Never write in English')
  })

  it('en 生成英文指令', () => {
    const d = languageDirective('en')
    expect(d).toContain('English')
    expect(d).not.toContain('Simplified Chinese')
  })

  it('other 返回空串（交给模型判断）', () => {
    expect(languageDirective('other')).toBe('')
  })
})

describe('summarizeTurn 进程内直连（dsh-model）', () => {
  const base = {
    agentName: 'DeepSeek Harness',
    projectDir: PLUGIN_DIR,
  }

  it('流式 text-delta 组装为摘要文本，且中文 transcript 注入硬性语言指令', async () => {
    const chunks = [
      { type: 'block-start', index: 0, blockType: 'text' },
      { type: 'text-delta', index: 0, text: '- 第一条' },
      { type: 'text-delta', index: 0, text: '\n- 第二条' },
      {
        type: 'block-end',
        index: 0,
        block: { type: 'text', text: '- 第一条\n- 第二条' },
      },
      { type: 'usage', usage: { inputTokens: 10, outputTokens: 20 } },
      { type: 'finish', reason: { kind: 'stop' } },
    ]
    let capturedSystem = ''
    let capturedEffort: string | undefined
    const llm: LlmLike = {
      stream: async function* (options) {
        capturedSystem = options.system ?? ''
        // 摘要压缩不传推理档位（无档位能力声明的模型传档位会被 dsh-llm 硬校验拒绝）
        capturedEffort = (options as { reasoningEffort?: string }).reasoningEffort
        for (const c of chunks) yield c
      },
    }
    const out = await summarizeTurn(
      {},
      {
        ...base,
        summarizeMode: 'dsh-model',
        summarizeProvider: 'deepseek-official',
        summarizeModel: 'deepseek-v4-flash',
        llm,
      },
      PLUGIN_DIR,
      '[User] 帮我总结一下这段对话\n[Assistant] 好的',
    )
    expect(out).toBe('- 第一条\n- 第二条')
    // 摘要压缩任务不指定推理档位：避免无档位能力模型触发 UNSUPPORTED_REASONING_EFFORT
    expect(capturedEffort).toBeUndefined()
    expect(capturedSystem).toContain('Mandatory language rule')
    expect(capturedSystem).toContain('IMPORTANT: the [User] text is in Simplified Chinese')
    expect(capturedSystem).toContain('Never write in English')
  })

  it('配置了模型声明的推理档位时透传给 stream；空串/缺省不传（无声明模型不触发硬校验）', async () => {
    const captured: string[] = []
    const llm: LlmLike = {
      stream: async function* (options) {
        captured.push((options as { reasoningEffort?: string }).reasoningEffort ?? '')
        yield { type: 'text-delta', index: 0, text: '- 带档位的摘要' }
        yield { type: 'finish', reason: { kind: 'stop' } }
      },
    }
    const baseOpts = {
      ...base,
      summarizeMode: 'dsh-model' as const,
      summarizeProvider: 'deepseek-official',
      summarizeModel: 'deepseek-v4-pro',
      llm,
    }
    const out = await summarizeTurn(
      {},
      { ...baseOpts, summarizeReasoningEffort: 'high' },
      PLUGIN_DIR,
      'transcript',
    )
    expect(out).toBe('- 带档位的摘要')
    expect(captured).toEqual(['high'])
    // 空串（跟随模型默认）不传参
    await summarizeTurn({}, { ...baseOpts, summarizeReasoningEffort: '' }, PLUGIN_DIR, 'transcript')
    expect(captured).toEqual(['high', ''])
  })

  it('error finish 抛错（调用方写 unavailable note）；非瞬态 AUTH 不重试', async () => {
    let calls = 0
    const llm: LlmLike = {
      stream: async function* () {
        calls += 1
        yield { type: 'finish', reason: { kind: 'error', failure: { message: 'AUTH failed' } } }
      },
    }
    await expect(
      summarizeTurn(
        {},
        {
          ...base,
          summarizeMode: 'dsh-model',
          summarizeProvider: 'deepseek-official',
          summarizeModel: 'deepseek-v4-flash',
          llm,
        },
        PLUGIN_DIR,
        'transcript',
      ),
    ).rejects.toThrow(/deepseek-official\/deepseek-v4-flash/)
    expect(calls).toBe(1)
  })

  it('RATE_LIMIT（429）瞬态错误：有限重试后成功，重试携带上下文', async () => {
    let calls = 0
    const llm: LlmLike = {
      stream: async function* () {
        calls += 1
        if (calls < 3) {
          yield {
            type: 'finish',
            reason: {
              kind: 'error',
              failure: { message: '429 status code (no body)', code: 'RATE_LIMIT' },
            },
          }
        }
        yield { type: 'text-delta', index: 0, text: '- 重试后的摘要' }
        yield { type: 'finish', reason: { kind: 'stop' } }
      },
    }
    const out = await summarizeTurn(
      {},
      {
        ...base,
        summarizeMode: 'dsh-model',
        summarizeProvider: 'amd-cloud',
        summarizeModel: 'DeepSeek-V4-Flash',
        llm,
      },
      PLUGIN_DIR,
      '[User] 帮我总结\n[Assistant] 好',
    )
    expect(out).toBe('- 重试后的摘要')
    expect(calls).toBe(3) // 2 次 RATE_LIMIT + 1 次成功
  })

  it('RATE_LIMIT 持续限速：重试耗尽后抛错，消息含 provider/model 与尝试次数', async () => {
    let calls = 0
    const llm: LlmLike = {
      stream: async function* () {
        calls += 1
        yield {
          type: 'finish',
          reason: {
            kind: 'error',
            failure: { message: '429 status code (no body)', code: 'RATE_LIMIT' },
          },
        }
      },
    }
    await expect(
      summarizeTurn(
        {},
        {
          ...base,
          summarizeMode: 'dsh-model',
          summarizeProvider: 'amd-cloud',
          summarizeModel: 'DeepSeek-V4-Flash',
          llm,
        },
        PLUGIN_DIR,
        'transcript',
      ),
    ).rejects.toThrow(/amd-cloud\/DeepSeek-V4-Flash.*3 attempt\(s\)/)
    expect(calls).toBe(3)
  })

  it('summarizeMaxAttempts 可配：持续限速按配置次数耗尽（provider 建议延迟优先）', async () => {
    let calls = 0
    const llm: LlmLike = {
      stream: async function* () {
        calls += 1
        yield {
          type: 'finish',
          reason: {
            kind: 'error',
            failure: {
              message: '429 status code (no body)',
              code: 'RATE_LIMIT',
              providerRetryAfterMs: 1,
            },
          },
        }
      },
    }
    await expect(
      summarizeTurn(
        {},
        {
          ...base,
          summarizeMode: 'dsh-model',
          summarizeProvider: 'amd-cloud',
          summarizeModel: 'DeepSeek-V4-Flash',
          summarizeMaxAttempts: 5,
          llm,
        },
        PLUGIN_DIR,
        'transcript',
      ),
    ).rejects.toThrow(/amd-cloud\/DeepSeek-V4-Flash.*5 attempt\(s\)/)
    expect(calls).toBe(5)
  })

  it('QUOTA（余额不足）非瞬态：不重试', async () => {
    let calls = 0
    const llm: LlmLike = {
      stream: async function* () {
        calls += 1
        yield {
          type: 'finish',
          reason: {
            kind: 'error',
            failure: { message: 'quota exceeded', code: 'QUOTA' },
          },
        }
      },
    }
    await expect(
      summarizeTurn(
        {},
        {
          ...base,
          summarizeMode: 'dsh-model',
          summarizeProvider: 'amd-cloud',
          summarizeModel: 'DeepSeek-V4-Flash',
          llm,
        },
        PLUGIN_DIR,
        'transcript',
      ),
    ).rejects.toThrow()
    expect(calls).toBe(1)
  })

  it('流中抛出的错误（无 finish chunk）也按瞬态判定重试', async () => {
    let calls = 0
    const llm: LlmLike = {
      stream: async function* () {
        calls += 1
        if (calls < 2) throw new Error('network error: ECONNRESET')
        yield { type: 'text-delta', index: 0, text: '- 第二次成功' }
        yield { type: 'finish', reason: { kind: 'stop' } }
      },
    }
    const out = await summarizeTurn(
      {},
      {
        ...base,
        summarizeMode: 'dsh-model',
        summarizeProvider: 'amd-cloud',
        summarizeModel: 'DeepSeek-V4-Flash',
        llm,
      },
      PLUGIN_DIR,
      'transcript',
    )
    expect(out).toBe('- 第二次成功')
    expect(calls).toBe(2)
  })

  it('llm 服务缺席时抛错', async () => {
    await expect(
      summarizeTurn(
        {},
        {
          ...base,
          summarizeMode: 'dsh-model',
          summarizeProvider: 'deepseek-official',
          summarizeModel: 'deepseek-v4-flash',
          llm: null,
        },
        PLUGIN_DIR,
        'transcript',
      ),
    ).rejects.toThrow(/dsh-model backend unavailable/)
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
