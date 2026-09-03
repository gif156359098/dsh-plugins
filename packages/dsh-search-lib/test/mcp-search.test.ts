import { describe, expect, it, vi } from 'vitest'
import {
  callSearchTool,
  mcpCall,
  mcpSearch,
  parseCallTexts,
  parseSseData,
  parseToolList,
  probeMcpTools,
  searchTextToSources,
  type McpFetchDeps,
  type McpRawResponse,
} from '../src/mcp-search'

/** 构造 SSE 响应（单事件 data 行 JSON）。 */
function sseResponse(payload: unknown): McpRawResponse {
  const text = 'event: message\ndata: ' + JSON.stringify(payload) + '\n\n'
  return {
    status: 200,
    headers: { get: () => 'text/event-stream' },
    body: {
      async *[Symbol.asyncIterator]() {
        yield new TextEncoder().encode(text)
      },
    },
  }
}

const deps = (
  body: AsyncIterable<Uint8Array> = sseResponse({} as unknown).body as AsyncIterable<Uint8Array>,
): McpFetchDeps => ({
  fetch: vi.fn(async () => ({
    status: 200,
    headers: { get: () => 'text/event-stream' },
    body,
  })) as never,
})

describe('parseSseData', () => {
  it('提取 data 行 JSON', () => {
    const out = parseSseData('event: message\ndata: {"a":1}\n\nevent: message\ndata: {"b":2}\n\n')
    expect(out).toEqual([{ a: 1 }, { b: 2 }])
  })
  it('容忍非 JSON / 空 data 行', () => {
    const out = parseSseData('event: message\ndata: [DONE]\n\n')
    expect(out).toEqual([])
  })
})

describe('parseToolList', () => {
  it('提取 tools 清单', () => {
    const json = JSON.stringify({
      result: {
        tools: [{ name: 'web_search_exa', description: 'Search the web' }, { name: 'read_file' }],
      },
      jsonrpc: '2.0',
      id: 1,
    })
    const tools = parseToolList('event: message\ndata: ' + json + '\n\n')
    expect(tools).toEqual([
      { name: 'web_search_exa', description: 'Search the web' },
      { name: 'read_file', description: undefined },
    ])
  })
  it('error 信封 → null', () => {
    const json = JSON.stringify({ error: { message: 'boom' }, jsonrpc: '2.0', id: 1 })
    expect(parseToolList('event: message\ndata: ' + json + '\n\n')).toBeNull()
  })
})

describe('parseCallTexts', () => {
  it('提取 content[].text 数组', () => {
    const json = JSON.stringify({
      result: {
        content: [
          { type: 'text', text: 'Title: A\nURL: https://a' },
          { type: 'text', text: 'second' },
        ],
      },
      jsonrpc: '2.0',
      id: 2,
    })
    const texts = parseCallTexts('data: ' + json + '\n\n')
    expect(texts).toEqual(['Title: A\nURL: https://a', 'second'])
  })
  it('error 信封抛错', () => {
    const json = JSON.stringify({ error: { message: 'quantum limit' }, jsonrpc: '2.0', id: 2 })
    expect(() => parseCallTexts('data: ' + json + '\n\n')).toThrow('quantum limit')
  })
})

describe('mcpCall', () => {
  it('非 200 → 抛错', async () => {
    const f = vi.fn(async () => ({
      status: 500,
      headers: { get: () => 'text/plain' },
      body: (async function* () {})() as AsyncIterable<Uint8Array>,
    })) as never
    await expect(mcpCall({ fetch: f }, 'https://x', {}, { method: 'tools/list' })).rejects.toThrow(
      'HTTP 500',
    )
  })
  it('超时 → 抛错', async () => {
    const f = vi.fn(async (_url: string, init: { signal?: AbortSignal }) => {
      if (init.signal === undefined) throw new Error('no signal')
      // 模拟真实 fetch：信号中止 → reject AbortError（超时由 mcpCall 切断）
      await new Promise((_resolve, reject) => {
        init.signal?.addEventListener('abort', () => {
          reject(new DOMException('aborted', 'AbortError'))
        })
      })
      return sseResponse({})
    }) as never
    await expect(
      mcpCall({ fetch: f, timeoutMs: 10 }, 'https://x', {}, { method: 'tools/list' }),
    ).rejects.toThrow('timed out')
  })
})

describe('probeMcpTools / callSearchTool / mcpSearch', () => {
  it('probeMcpTools 走 tools/list 并解析工具清单', async () => {
    const json = JSON.stringify({
      result: { tools: [{ name: 'web_search_exa', description: 'Search the web' }] },
      jsonrpc: '2.0',
      id: 1,
    })
    const tools = await probeMcpTools(
      deps(sseResponse(JSON.parse(json)).body as AsyncIterable<Uint8Array>),
      'https://x',
      {},
    )
    expect(tools).toEqual([{ name: 'web_search_exa', description: 'Search the web' }])
  })
  it('callSearchTool 走 tools/call，错误信封抛错', async () => {
    const f = vi.fn(async () =>
      sseResponse(
        JSON.parse(JSON.stringify({ error: { message: 'bad key' }, jsonrpc: '2.0', id: 2 })),
      ),
    ) as never
    await expect(
      callSearchTool({ fetch: f }, 'https://x', {}, 'web_search_exa', 'query'),
    ).rejects.toThrow('bad key')
  })
  it('mcpSearch 全链路：call → 文本 → sources', async () => {
    const f = vi.fn(async () =>
      sseResponse(
        JSON.parse(
          JSON.stringify({
            result: {
              content: [
                {
                  type: 'text',
                  text: 'Title: DeepSeek Pricing\nURL: https://api-docs.deepseek.com/pricing',
                },
              ],
            },
            jsonrpc: '2.0',
            id: 2,
          }),
        ),
      ),
    ) as never
    const sources = await mcpSearch(
      { fetch: f },
      { url: 'https://x', headers: {}, toolName: 'web_search_exa' },
      'query',
    )
    expect(sources).toHaveLength(1)
    expect(sources[0].url).toBe('https://api-docs.deepseek.com/pricing')
  })
})

describe('searchTextToSources', () => {
  it('从搜索文本提取 URL/Title/摘要', () => {
    const sources = searchTextToSources([
      'Title: DeepSeek Pricing\nURL: https://api-docs.deepseek.com/pricing\nHighlights: ...',
    ])
    expect(sources).toHaveLength(1)
    expect(sources[0].url).toBe('https://api-docs.deepseek.com/pricing')
    expect(sources[0].title).toBe('DeepSeek Pricing')
  })
  it('无 URL 时占位', () => {
    const sources = searchTextToSources(['plain text no url'])
    expect(sources[0].url).toBe('https://mcp-search.local')
  })
})
