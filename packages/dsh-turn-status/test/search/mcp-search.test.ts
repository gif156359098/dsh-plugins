import { createServer } from 'node:http'
import { describe, expect, it, vi } from 'vitest'
import {
  callSearchTool,
  callToolTexts,
  mcpCall,
  mcpSearch,
  parseCallTexts,
  parseRouterToolList,
  parseSseData,
  parseToolList,
  probeMcpTools,
  probeRouterSearchSource,
  searchTextToSources,
  type McpFetchDeps,
  type McpRawResponse,
} from '../../src/search/mcp-search'
import type { RouterCallArgs } from '../../src/search/search-algorithm'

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
  it('没有 data: 行时按整段 JSON 解析（Streamable HTTP 可直接回 JSON，magpie 实测）', () => {
    const body = JSON.stringify({
      id: 1,
      jsonrpc: '2.0',
      result: { tools: [{ name: 'find_tools' }] },
    })
    expect(parseSseData(body)).toEqual([JSON.parse(body)])
  })
  it('整段非 JSON（网关 HTML 报错）→ 空数组', () => {
    expect(parseSseData('<html>502 Bad Gateway</html>')).toEqual([])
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
      {
        kind: 'mcp-direct',
        serverName: 'exa',
        url: 'https://x',
        headers: {},
        toolName: 'web_search_exa',
        score: 50,
      },
      'query',
    )
    expect(sources).toHaveLength(1)
    expect(sources[0].url).toBe('https://api-docs.deepseek.com/pricing')
  })
})

/** find_tools 的真实返回形态：一段说明 + 一个 JSON 工具数组。 */
function routerToolsText(tools: unknown[]): string {
  return (
    'Run one with call_tool, its name and arguments as its inputSchema says.\n' +
    JSON.stringify(tools, null, 1)
  )
}

const exaSearchTool = {
  name: 'Exa__web_search_exa',
  description: 'Search the web for any topic and get clean, ready-to-use content.',
  inputSchema: {
    type: 'object',
    properties: {
      query: { type: 'string' },
      objective: { type: 'string' },
      numResults: { type: 'number' },
    },
    required: ['query', 'objective'],
  },
}

const exaFetchTool = {
  name: 'Exa__web_fetch_exa',
  description: 'Fetch a URL and read its content.',
  inputSchema: { type: 'object', properties: { url: { type: 'string' } }, required: ['url'] },
}

describe('callToolTexts', () => {
  it('任意工具名 + 任意入参（不走 {query} 硬编码）', async () => {
    let seen: { name?: string; arguments?: unknown } = {}
    const f = vi.fn(async (_url: string, init: { body: string }) => {
      const payload = JSON.parse(init.body) as { params?: { name?: string; arguments?: unknown } }
      seen = payload.params ?? {}
      return sseResponse({
        jsonrpc: '2.0',
        id: 2,
        result: { content: [{ type: 'text', text: 'ok' }] },
      })
    }) as never
    const texts = await callToolTexts({ fetch: f }, 'https://x', {}, 'call_tool', {
      name: 'Exa__web_search_exa',
      arguments: { query: 'q' },
    })
    expect(texts).toEqual(['ok'])
    expect(seen.name).toBe('call_tool')
    expect(seen.arguments).toEqual({ name: 'Exa__web_search_exa', arguments: { query: 'q' } })
  })
})

describe('parseRouterToolList', () => {
  it('解析「说明 + JSON 数组」形态并保留 inputSchema', () => {
    const tools = parseRouterToolList([routerToolsText([exaSearchTool, exaFetchTool])])
    expect(tools?.map((t) => t.name)).toEqual(['Exa__web_search_exa', 'Exa__web_fetch_exa'])
    expect(tools?.[0].inputSchema).toEqual(exaSearchTool.inputSchema)
  })
  it('没有结果 / 不是 JSON → null', () => {
    expect(parseRouterToolList(['No tools match your query.'])).toBeNull()
    expect(parseRouterToolList(['[]'])).toBeNull()
  })
})

describe('probeRouterSearchSource', () => {
  it('find_tools 查出 Exa 搜索工具 → 选它并推导参数（跳过抓取型工具）', async () => {
    const f = vi.fn(async () =>
      sseResponse({
        jsonrpc: '2.0',
        id: 2,
        result: {
          content: [{ type: 'text', text: routerToolsText([exaSearchTool, exaFetchTool]) }],
        },
      }),
    ) as never
    const route = await probeRouterSearchSource({ fetch: f }, 'https://x', {}, 'find_tools')
    expect(route?.targetTool).toBe('Exa__web_search_exa')
    expect(route?.args).toEqual({
      queryKey: 'query',
      objectiveRequired: true,
      numResultsKey: 'numResults',
    })
    expect(route?.score).toBe(50)
  })
  it('路由后面没有搜索工具 → null（上层不用这个端点）', async () => {
    const f = vi.fn(async () =>
      sseResponse({
        jsonrpc: '2.0',
        id: 2,
        result: {
          content: [
            {
              type: 'text',
              text: routerToolsText([
                {
                  name: 'memory_search',
                  description: 'Search memory',
                  inputSchema: { type: 'object', properties: { query: { type: 'string' } } },
                },
              ]),
            },
          ],
        },
      }),
    ) as never
    const route = await probeRouterSearchSource({ fetch: f }, 'https://x', {}, 'find_tools')
    expect(route).toBeNull()
  })
})

describe('mcpSearch 路由型', () => {
  const source = {
    kind: 'mcp-router' as const,
    serverName: 'magpie',
    url: 'https://magpie/mcp',
    headers: {},
    finderTool: 'find_tools',
    callerTool: 'call_tool',
    targetTool: 'Exa__web_search_exa',
    args: {
      queryKey: 'query',
      objectiveRequired: true,
      numResultsKey: 'numResults',
    } satisfies RouterCallArgs,
    score: 40,
  }
  it('经 call_tool 转发，query/objective/numResults 都按探测到的形状填', async () => {
    let seen: { name?: string; arguments?: unknown } = {}
    const f = vi.fn(async (_url: string, init: { body: string }) => {
      const payload = JSON.parse(init.body) as { params?: { name?: string; arguments?: unknown } }
      seen = payload.params ?? {}
      return sseResponse({
        jsonrpc: '2.0',
        id: 2,
        result: {
          content: [
            { type: 'text', text: 'Title: 大肥鱼\nURL: https://example.com/a\nHighlights: 摸鱼中' },
          ],
        },
      })
    }) as never
    const sources = await mcpSearch({ fetch: f }, source, 'DeepSeek 热梗', { maxResults: 8 })
    expect(seen.name).toBe('call_tool')
    expect(seen.arguments).toEqual({
      name: 'Exa__web_search_exa',
      arguments: { query: 'DeepSeek 热梗', objective: 'DeepSeek 热梗', numResults: 8 },
    })
    expect(sources).toHaveLength(1)
    expect(sources[0].url).toBe('https://example.com/a')
  })
  it('目标工具 schema 没有 numResults 时不写该字段', async () => {
    let seen: { arguments?: { arguments?: Record<string, unknown> } } = {}
    const f = vi.fn(async (_url: string, init: { body: string }) => {
      const payload = JSON.parse(init.body) as {
        params?: { arguments?: { arguments?: Record<string, unknown> } }
      }
      seen = payload.params ?? {}
      return sseResponse({
        jsonrpc: '2.0',
        id: 2,
        result: { content: [{ type: 'text', text: 'plain' }] },
      })
    }) as never
    await mcpSearch(
      { fetch: f },
      { ...source, args: { queryKey: 'query', objectiveRequired: false } },
      'q',
      { maxResults: 8 },
    )
    expect(seen.arguments?.arguments).toEqual({ query: 'q' })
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
  it('无 URL 时保留素材、不伪造出处', () => {
    const sources = searchTextToSources(['plain text no url'])
    expect(sources[0].url).toBe('')
  })
  // exa 的 web_search_exa 一次 tools/call 返回「一段文本含多条结果」，
  // 每条以 Title:/URL:/Highlights: 起头（真实报文形态，见 2026-09 实测）。
  it('单段文本含多条结果时逐条切分（exa 形态）', () => {
    const text = [
      'Title: Models & Pricing - DeepSeek API Docs',
      'URL: https://api-docs.deepseek.com/quick_start/pricing/',
      'Published: N/A',
      'Author: N/A',
      'Highlights:',
      '| MODEL | | deepseek-v4-flash | deepseek-v4-pro |',
      '',
      'Title: 大模型API真实成本拆解：GPT-5.6、Claude、DeepSeek定价对比',
      'URL: https://example.com/cost',
      'Published: N/A',
      'Author: N/A',
      'Highlights:',
      '5.6-terra | 输入$2.5/M Token 输出$15/M Token',
    ].join('\n')
    const sources = searchTextToSources([text])
    expect(sources).toHaveLength(2)
    expect(sources[0].url).toBe('https://api-docs.deepseek.com/quick_start/pricing/')
    expect(sources[0].title).toBe('Models & Pricing - DeepSeek API Docs')
    expect(sources[1].url).toBe('https://example.com/cost')
    expect(sources[1].title).toContain('GPT-5.6')
    expect(sources[1].snippet).toContain('5.6-terra')
  })
  it('每条结果独立限长：前一条再长也不吞掉后续结果', () => {
    const filler = 'z'.repeat(4000)
    const text =
      'Title: A\nURL: https://a.example/\nHighlights:\n' +
      filler +
      '\nTitle: B\nURL: https://b.example/\nHighlights:\nBODY-B'
    const sources = searchTextToSources([text])
    expect(sources).toHaveLength(2)
    expect((sources[0].snippet ?? '').length).toBeLessThanOrEqual(2000)
    expect(sources[1].snippet).toContain('BODY-B')
    expect(sources[1].url).toBe('https://b.example/')
  })
  it('单条结果文本保持原行为（不切分）', () => {
    const sources = searchTextToSources([
      'Title: DeepSeek Pricing\nURL: https://api-docs.deepseek.com/pricing\nHighlights: ...',
    ])
    expect(sources).toHaveLength(1)
    expect(sources[0].snippet).toContain('Highlights')
  })
})

it('第一个完整的同 id SSE 响应立即返回；支持拆开的 UTF-8 与多行 data', async () => {
  const text =
    'data: {"id":9,"result":{}}\r\n\r\ndata: {"id":1,\r\ndata: "result":{"tools":[{"name":"中文"}]}}\r\n\r\n'
  const bytes = new TextEncoder().encode(text)
  const body = (async function* () {
    for (const byte of bytes) yield Uint8Array.of(byte)
    throw new Error('不该等下一块')
  })()
  expect((await probeMcpTools(deps(body), 'https://test', {}))?.[0].name).toBe('中文')
})

it('字节上限按 UTF-8 字节计；不得返回截断后的成功结果', async () => {
  const d = deps(sseResponse({ id: 2, result: { content: [{ text: '鱼'.repeat(100) }] } }).body!)
  await expect(
    callToolTexts({ ...d, maxBytes: 220 }, 'https://test', {}, 'search', {}),
  ).rejects.toThrow(/limit|size|large/i)
})

it('MCP isError 不当作网页正文', () => {
  expect(() =>
    parseCallTexts(
      JSON.stringify({ id: 2, result: { isError: true, content: [{ text: 'bad' }] } }),
    ),
  ).toThrow()
})

it('直连使用 schema 参数，优先返回 Tavily 结构化结果', async () => {
  let seen: unknown
  const result = {
    content: [{ text: 'duplicate' }],
    structuredContent: { results: [{ url: 'https://web.test', title: '鱼', content: '摘要' }] },
  }
  const rows = await mcpSearch(
    {
      fetch: async (_, init) => {
        seen = JSON.parse(init.body).params.arguments
        return sseResponse({ id: 2, result })
      },
    },
    {
      kind: 'mcp-direct',
      serverName: 'tavily',
      url: 'https://tavily',
      headers: {},
      toolName: 'tavily-search',
      score: 45,
      args: { queryKey: 'q', objectiveRequired: false, numResultsKey: 'max_results' },
    },
    '词',
    { maxResults: 4 },
  )
  expect(seen).toEqual({ q: '词', max_results: 4 })
  expect(rows).toEqual([{ url: 'https://web.test', title: '鱼', snippet: '摘要' }])
})

it('JSON 文本的 results 解析为多个真实来源；无结果是空数组', () => {
  expect(searchTextToSources(['{"results":[]}'])).toEqual([])
  expect(
    searchTextToSources([
      '{"results":[{"url":"javascript:bad","content":"无链接"},{"url":"https://ok/","content":"有出处"}]}',
    ]).map((s) => s.url),
  ).toEqual(['', 'https://ok/'])
})

it('解析 Markdown 结果链接与无结果提示', () => {
  expect(searchTextToSources(['[示例](https://web.test/example)\n摘要'])[0].url).toBe(
    'https://web.test/example',
  )
  expect(searchTextToSources(['No search results found.'])).toEqual([])
})

it('JSON 响应校验请求 id', async () => {
  const asJson = (id: number): McpFetchDeps => ({
    fetch: async () => ({
      status: 200,
      headers: { get: () => 'application/json' },
      body: (async function* () {
        yield new TextEncoder().encode(
          JSON.stringify({
            id,
            result: {
              tools: [
                { name: 'web_search', inputSchema: { properties: { q: { type: 'string' } } } },
              ],
            },
          }),
        )
      })(),
    }),
  })
  expect((await probeMcpTools(asJson(1), 'https://test', {}))?.[0].inputSchema).toEqual({
    properties: { q: { type: 'string' } },
  })
  await expect(probeMcpTools(asJson(2), 'https://test', {})).rejects.toThrow(/matching/)
})

it('原生 fetch 遇到仍打开的 SSE 连接，读到本次结果即可返回', async () => {
  const server = createServer((_req, res) => {
    res.writeHead(200, { 'Content-Type': 'text/event-stream' })
    res.write(
      'data: ' +
        JSON.stringify({ jsonrpc: '2.0', id: 1, result: { tools: [{ name: 'web_search_exa' }] } }) +
        '\n\n',
    )
  })
  await new Promise<void>((resolve, reject) =>
    server.once('error', reject).listen(0, '127.0.0.1', resolve),
  )
  try {
    const address = server.address()
    if (!address || typeof address === 'string') throw new Error('missing loopback address')
    const tools = await probeMcpTools(
      { fetch: globalThis.fetch as McpFetchDeps['fetch'], timeoutMs: 1000 },
      'http://127.0.0.1:' + address.port,
      {},
    )
    expect(tools?.map((tool) => tool.name)).toEqual(['web_search_exa'])
  } finally {
    server.closeAllConnections()
    await new Promise<void>((resolve) => server.close(() => resolve()))
  }
})
