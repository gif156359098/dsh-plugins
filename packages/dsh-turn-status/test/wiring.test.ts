import type { StreamChunk } from '@deepseek-ai/dsh-llm'
import { describe, expect, it } from 'vitest'
import { createGenerateRoutes } from '../src/wiring.js'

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

describe('createGenerateRoutes', () => {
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
  it('MCP 源命中：走 MCP 分支（web 不触发），网络失败时返回 search-failed', async () => {
    let webCalled = false
    const web = {
      search: async () => {
        webCalled = true
        return { sources, truncated: false }
      },
    }
    const llm = {
      stream: async () => {
        // 不应被调用（MCP 分支失败在网络已断，不会进 llm）
        throw new Error('llm not expected')
      },
    }
    // 注入无效 MCP 源（模拟探测命中 exa 但端点不可达 → MCP 搜索失败）
    const routes = createGenerateRoutes(ctxWith({ web, llm }).get, {
      searchSourceOverride: {
        kind: 'mcp-direct',
        serverName: 'exa',
        url: 'http://127.0.0.1:1/never', // 不可达端点（无真实网络依赖）
        headers: { 'x-api-key': 'k' },
        toolName: 'web_search_exa',
        score: 50,
      },
    })
    const outcome = await routes.generate({ locale: 'zh', count: 12 })
    // MCP 分支先试：端点不可达 → 搜索失败；不触发 web（webCalled=false）
    expect(webCalled).toBe(false)
    expect(outcome.ok).toBe(false)
    if (outcome.ok) return
    expect(outcome.error.code).toBe('search-failed')
  })
})
