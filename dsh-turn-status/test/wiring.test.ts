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

describe('createGenerateRoutes', () => {
  it('web 缺失 → web-unavailable', async () => {
    const routes = createGenerateRoutes(ctxWith({ llm: fakeLlm([]) }).get)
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
    const routes = createGenerateRoutes(ctxWith({ web, llm }).get)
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
    expect((seenOptions as { maxTokens?: number }).maxTokens).toBe(800)
  })
  it('web.search 抛错 → search-failed', async () => {
    const web = {
      search: async () => {
        throw new Error('net down')
      },
    }
    const routes = createGenerateRoutes(ctxWith({ web, llm: fakeLlm([]) }).get)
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
    const routes = createGenerateRoutes(ctxWith({ web: fakeWeb(), llm }).get)
    const outcome = await routes.generate({ locale: 'zh' })
    expect(outcome.ok).toBe(false)
    if (outcome.ok) return
    expect(outcome.error.code).toBe('generation-failed')
  })
})
