import type { StreamChunk } from '@deepseek-ai/dsh-llm'
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it, vi } from 'vitest'
import { createGenerateRoutes, readPatchTexts } from '../src/wiring.js'

const sources = [{ url: 'https://example.com/a', title: '热梗合集', snippet: '推理到一半饿了' }]

function fakeLlm(chunks: StreamChunk[]) {
  return {
    async *stream() {
      for (const c of chunks) yield c
    },
  }
}

function fakeWeb() {
  return { search: async () => ({ sources, truncated: false }) }
}

function ctxWith(services: Record<string, unknown>) {
  return { get: (name: string) => services[name] }
}

/** 无 MCP 覆盖（null = 明确走 web 兜底，跳过真实 patch 探测）。 */
function routesNoMcp(get: (name: string) => unknown) {
  return createGenerateRoutes(get, { searchSourceOverride: null })
}

describe('readPatchTexts', () => {
  it('只读当前 profile、home、显式 overlay，不枚举同级目录', () => {
    const home = mkdtempSync(join(tmpdir(), 'dts-patch-'))
    const patchPath = join(home, 'custom.yml')
    const overlay = join(home, 'overlay.yml')
    writeFileSync(join(home, 'cordis.patch.yml'), 'machine')
    writeFileSync(patchPath, 'profile')
    writeFileSync(overlay, 'overlay')
    mkdirSync(join(home, 'profiles', 'other'), { recursive: true })
    writeFileSync(join(home, 'profiles', 'other', 'cordis.patch.yml'), 'other secret')
    expect(readPatchTexts(home, { patchPath, overlayPaths: [overlay] })).toEqual([
      'profile',
      'machine',
      'overlay',
    ])
    expect(readPatchTexts(home)).toEqual(['machine'])
  })
  it('没有 profiles 目录（旧布局）→ 只读 machine 层', () => {
    const home = mkdtempSync(join(tmpdir(), 'dts-patch-flat-'))
    writeFileSync(join(home, 'cordis.patch.yml'), '[]\n')
    expect(readPatchTexts(home)).toEqual(['[]\n'])
  })
})

describe('createGenerateRoutes', () => {
  it('缺省可选服务即使抛错也仍可走宿主 web', async () => {
    const routes = routesNoMcp((name) => {
      if (name === 'web') return fakeWeb()
      if (name === 'llm') return fakeLlm([{ type: 'text-delta', index: 0, text: '["row"]' }])
      throw new Error('Service not registered')
    })
    expect(await routes.generate({ locale: 'en' })).toMatchObject({ ok: true })
  })
  it('依次试第二个 MCP，复用素材但重新生成，更换凭据和素材过期都重新取数', async () => {
    let llmCalls = 0
    let searchCalls = 0
    const source = { ...deadMcpSource(), url: 'https://search.example/search' }
    const bad = { ...source, url: 'https://failed.example/search' }
    const web = { search: vi.fn() }
    const llm = {
      stream: () =>
        fakeLlm([
          { type: 'text-delta', index: 0, text: JSON.stringify(['phrase ' + ++llmCalls]) },
        ]).stream(),
    }
    const request = vi.fn(async (input: string, init: RequestInit) => {
      if (input === bad.url) return new Response('upstream failure', { status: 503 })
      searchCalls++
      const { id } = JSON.parse(String(init.body))
      return Response.json({
        jsonrpc: '2.0',
        id,
        result: {
          content: [
            {
              type: 'text',
              text: 'Title: Sample\nURL: https://example.org/demo\nText: Meme examples',
            },
          ],
        },
      })
    })
    vi.stubGlobal('fetch', request)
    vi.useFakeTimers()
    try {
      const routes = createGenerateRoutes(ctxWith({ web, llm }).get, {
        searchSourceOverride: [bad, source],
      })
      for (let i = 1; i <= 2; i++) {
        expect(await routes.generate({ locale: 'en' })).toMatchObject({
          ok: true,
          value: { phrases: ['phrase ' + i], sources: [{ url: 'https://example.org/demo' }] },
        })
      }
      expect(searchCalls).toBe(1)
      expect(request).toHaveBeenCalledTimes(2)
      source.headers['x-api-key'] = 'rotated'
      await routes.generate({ locale: 'en' })
      expect(searchCalls).toBe(2)
      vi.advanceTimersByTime(5 * 60_000)
      await routes.generate({ locale: 'en' })
      expect(searchCalls).toBe(3)
      expect(web.search).not.toHaveBeenCalled()
    } finally {
      vi.useRealTimers()
      vi.unstubAllGlobals()
    }
  })
  it('宿主 web 不响应时中止请求，仍可显式选深搜', async () => {
    vi.useFakeTimers()
    let observed: AbortSignal | undefined
    try {
      const routes = routesNoMcp(
        ctxWith({
          llm: fakeLlm([]),
          agents: fakeAgents('[]'),
          web: {
            search: (_req: unknown, signal: AbortSignal) => {
              observed = signal
              return new Promise(() => {})
            },
          },
        }).get,
      )
      const outcome = routes.generate({ locale: 'en' })
      await vi.advanceTimersByTimeAsync(6000)
      expect(await outcome).toMatchObject({ ok: false, error: { code: 'deep-search-available' } })
      expect(observed?.aborted).toBe(true)
    } finally {
      vi.useRealTimers()
    }
  })
  it('web 缺失 → web-unavailable', async () => {
    const routes = routesNoMcp(ctxWith({ llm: fakeLlm([]) }).get)
    const outcome = await routes.generate({ locale: 'zh' })
    expect(outcome).toEqual({
      ok: false,
      error: { code: 'web-unavailable', message: 'web search service unavailable' },
    })
  })
  it('llm 缺失 → llm-unavailable', async () => {
    const routes = createGenerateRoutes(ctxWith({ web: fakeWeb() }).get)
    const outcome = await routes.generate({ locale: 'zh' })
    expect(outcome).toEqual({
      ok: false,
      error: { code: 'llm-unavailable', message: 'llm service unavailable' },
    })
  })
  it('正常路径：web 检索 + llm 文本块汇聚 → 短语', async () => {
    const seenSearch: Array<{ query: string; maxResults?: number }> = []
    let seenOptions: unknown
    const web = {
      search: async (req: { query: string; maxResults?: number }) => {
        seenSearch.push(req)
        return { sources, truncated: false }
      },
    }
    const llm = {
      stream: (options: unknown) => {
        seenOptions = options
        return fakeLlm([
          { type: 'text-delta', index: 0, text: '["摸' },
          { type: 'text-delta', index: 0, text: '鱼"]' },
          { type: 'finish', reason: { kind: 'stop' } },
        ]).stream()
      },
    }
    const routes = routesNoMcp(ctxWith({ web, llm }).get)
    const outcome = await routes.generate({ locale: 'zh', count: 12 })
    expect(outcome.ok).toBe(true)
    if (!outcome.ok) return
    expect(outcome.value.phrases).toEqual(['摸鱼'])
    expect(seenSearch[0].query).toContain('DeepSeek')
    expect(seenSearch[0].maxResults).toBe(8)
    expect(
      (seenOptions as { provider?: string; model?: string; maxTokens?: number }).provider,
    ).toBe('deepseek-official')
    expect((seenOptions as { model?: string }).model).toBe('deepseek-v4-flash')
    expect((seenOptions as { maxTokens?: number }).maxTokens).toBe(2000)
  })
  it('默认模型存在时用其 provider/model + reasoningEffort=off（per-request 不改全局）', async () => {
    const web = fakeWeb()
    let seenOptions: Record<string, unknown> = {}
    const llm = {
      stream: (options: unknown) => {
        seenOptions = options as Record<string, unknown>
        return fakeLlm([
          { type: 'text-delta', index: 0, text: '["摸鱼"]' },
          { type: 'finish', reason: { kind: 'stop' } },
        ]).stream()
      },
    }
    const routes = routesNoMcp(
      ctxWith({
        web,
        llm,
        agentDefaultModel: {
          currentSelection: () => ({
            provider: 'deepseek-official',
            model: 'deepseek-v4-flash-vision-exp',
            reasoningEffort: 'max',
          }),
        },
      }).get,
    )
    const outcome = await routes.generate({ locale: 'zh', count: 12 })
    expect(outcome.ok).toBe(true)
    expect(seenOptions.model).toBe('deepseek-v4-flash-vision-exp')
    expect(seenOptions.reasoningEffort).toBe('off')
  })
  it('web.search 抛错 → search-failed', async () => {
    const web = {
      search: async () => {
        throw new Error('net down')
      },
    }
    const routes = routesNoMcp(ctxWith({ web, llm: fakeLlm([]) }).get)
    const outcome = await routes.generate({ locale: 'zh' })
    expect(outcome.ok).toBe(false)
    if (outcome.ok) return
    expect(outcome.error.code).toBe('search-failed')
  })
  it('llm.stream 抛错 → generation-failed', async () => {
    const llm = {
      stream: async () => {
        throw new Error('model down')
      },
    }
    const routes = routesNoMcp(ctxWith({ web: fakeWeb(), llm }).get)
    const outcome = await routes.generate({ locale: 'zh' })
    expect(outcome.ok).toBe(false)
    if (outcome.ok) return
    expect(outcome.error.code).toBe('generation-failed')
  })
  it('MCP 失败 → 回退 ctx.web（候选链，web 会被调用）', async () => {
    let webCalled = false
    const web = {
      search: async () => {
        webCalled = true
        return { sources, truncated: false }
      },
    }
    const llm = {
      stream: () =>
        fakeLlm([
          { type: 'text-delta', index: 0, text: '["摸鱼"]' },
          { type: 'finish', reason: { kind: 'stop' } },
        ]).stream(),
    }
    const routes = createGenerateRoutes(ctxWith({ web, llm }).get, {
      searchSourceOverride: deadMcpSource(),
    })
    const outcome = await routes.generate({ locale: 'zh', count: 12 })
    expect(webCalled).toBe(true)
    expect(outcome.ok).toBe(true)
  })
  it('深搜创建超时后释放迟到的会话且不发送任务', async () => {
    vi.useFakeTimers()
    const dispose = vi.fn(async () => {})
    const followup = vi.fn()
    let finish!: (handle: unknown) => void
    const agents = {
      create: () =>
        new Promise((resolve) => {
          finish = resolve
        }),
    }
    try {
      const routes = routesNoMcp(ctxWith({ agents, llm: fakeLlm([]) }).get)
      const result = routes.generate({ locale: 'en', mode: 'deep' })
      await vi.advanceTimersByTimeAsync(90_000)
      expect(await result).toMatchObject({ ok: false, error: { code: 'agent-failed' } })
      finish({ agent: { followup }, dispose })
      await vi.advanceTimersByTimeAsync(0)
      expect(followup).not.toHaveBeenCalled()
      expect(dispose).toHaveBeenCalledOnce()
    } finally {
      vi.useRealTimers()
    }
  })
  it('快搜失败时返回深搜选项，只在显式请求后启动后台 agent', async () => {
    const llm = {
      stream: async () => {
        throw new Error('llm not expected')
      },
    }
    const web = {
      search: async () => {
        throw new Error('web down')
      },
    }
    let created = false
    const agents = fakeAgents('["摸鱼","大肥鱼在中"]', () => {
      created = true
    })
    const routes = createGenerateRoutes(ctxWith({ web, llm, agents }).get, {
      searchSourceOverride: deadMcpSource(),
    })
    const fast = await routes.generate({ locale: 'zh', count: 12 })
    expect(fast).toMatchObject({ ok: false, error: { code: 'deep-search-available' } })
    expect(created).toBe(false)
    const outcome = await routes.generate({ locale: 'zh', count: 12, mode: 'deep' })
    expect(created).toBe(true)
    expect(outcome.ok).toBe(true)
    if (!outcome.ok) return
    expect(outcome.value.phrases).toEqual(['摸鱼', '大肥鱼在中'])
    expect(outcome.value.sources).toEqual([])
  })
  it('MCP + web 都失败且没有 agents 服务 → 返回第一个搜索错误', async () => {
    const llm = fakeLlm([])
    const web = {
      search: async () => {
        throw new Error('web down')
      },
    }
    const routes = createGenerateRoutes(ctxWith({ web, llm }).get, {
      searchSourceOverride: deadMcpSource(),
    })
    const outcome = await routes.generate({ locale: 'zh' })
    expect(outcome.ok).toBe(false)
    if (outcome.ok) return
    expect(outcome.error.code).toBe('search-failed')
  })
})

/** 不可达的 MCP 源（连接被拒立即失败，不依赖真实网络）。 */
function deadMcpSource() {
  return {
    kind: 'mcp-direct' as const,
    serverName: 'exa',
    url: 'http://127.0.0.1:1/never',
    headers: { 'x-api-key': 'k' },
    toolName: 'web_search_exa',
    score: 50,
  }
}

/** 假的后台 agent 服务：create 返回一个只产出固定文本的会话。 */
function fakeAgents(finalText: string, onCreate?: () => void) {
  const events = [
    {
      type: 'assistant/message',
      data: { message: { content: [{ type: 'text', text: finalText }] } },
    },
  ]
  return {
    create: async () => {
      onCreate?.()
      return {
        agent: {
          followup: () => {},
          whenIdle: async () => {},
          session: { snapshotEvents: () => events },
        },
        dispose: async () => {},
      }
    },
  }
}

/** 带默认模型选择的 ctx（provider/model 会传给 llm.stream）。 */
function ctxWithDefaultModel(llm: unknown) {
  return ctxWith({
    web: fakeWeb(),
    llm,
    agentDefaultModel: {
      currentSelection: () => ({
        provider: 'magpie',
        model: 'raccoon/sn-deepseek-v4-1-flash-1017',
        reasoningEffort: 'high',
      }),
    },
  }).get
}

describe('createGenerateRoutes 的 reasoning effort 选择', () => {
  it('模型没有 off 档时用它声明的最低档（不再硬编码 off）', async () => {
    const seen: Array<{ reasoningEffort?: string }> = []
    const llm = {
      resolveModelInfo: async () => ({
        reasoning: { efforts: [{ id: 'minimal' }, { id: 'low' }, { id: 'max' }] },
      }),
      stream: (options: { reasoningEffort?: string }) => {
        seen.push(options)
        return fakeLlm([
          { type: 'text-delta', index: 0, text: '["摸鱼"]' },
          { type: 'finish', reason: { kind: 'stop' } },
        ]).stream()
      },
    }
    const routes = routesNoMcp(ctxWithDefaultModel(llm))
    const outcome = await routes.generate({ locale: 'zh' })
    expect(outcome.ok).toBe(true)
    expect(seen[0].reasoningEffort).toBe('minimal')
  })
  it('模型声明了 off 时优先用 off', async () => {
    const seen: Array<{ reasoningEffort?: string }> = []
    const llm = {
      resolveModelInfo: async () => ({
        reasoning: { efforts: [{ id: 'off' }, { id: 'low' }, { id: 'high' }] },
      }),
      stream: (options: { reasoningEffort?: string }) => {
        seen.push(options)
        return fakeLlm([
          { type: 'text-delta', index: 0, text: '["摸鱼"]' },
          { type: 'finish', reason: { kind: 'stop' } },
        ]).stream()
      },
    }
    const routes = routesNoMcp(ctxWithDefaultModel(llm))
    const outcome = await routes.generate({ locale: 'zh' })
    expect(outcome.ok).toBe(true)
    expect(seen[0].reasoningEffort).toBe('off')
  })
  it('能力查询失败且首次仍报 UNSUPPORTED_REASONING_EFFORT：脱掉 effort 重试一次并成功', async () => {
    const seen: Array<{ reasoningEffort?: string }> = []
    const failChunks = [
      {
        type: 'finish',
        reason: {
          kind: 'error',
          failure: {
            message: 'provider "magpie" model "m" does not support reasoning effort "off"',
            code: 'UNSUPPORTED_REASONING_EFFORT',
          },
        },
      },
    ] as unknown as StreamChunk[]
    const llm = {
      resolveModelInfo: async () => {
        throw new Error('unknown provider')
      },
      stream: (options: { reasoningEffort?: string }) => {
        seen.push(options)
        if (options.reasoningEffort !== undefined) return fakeLlm(failChunks).stream()
        return fakeLlm([
          { type: 'text-delta', index: 0, text: '["摸鱼"]' },
          { type: 'finish', reason: { kind: 'stop' } },
        ]).stream()
      },
    }
    const routes = routesNoMcp(ctxWithDefaultModel(llm))
    const outcome = await routes.generate({ locale: 'zh' })
    expect(outcome.ok).toBe(true)
    expect(seen.map((o) => o.reasoningEffort)).toEqual(['off', undefined])
  })
})
