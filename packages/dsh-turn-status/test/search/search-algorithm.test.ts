import { describe, expect, it } from 'vitest'
import {
  buildRouterArgs,
  isRouterMetaTool,
  MCP_CLIENT_NAME,
  parseMcpEntries,
  pickSearchTool,
  preselectSearchSource,
  preselectSearchSources,
  routerPair,
  searchScore,
  SourceCache,
  type McpPatchEntry,
  type McpToolInfo,
} from '../../src/search/search-algorithm'

const patchText = `# Machine-level user patch layer
- insert:
    - id: mcp-cherrystudio
      name: "@deepseek-ai/dsh-mcp-client"
      config:
        serverName: cherrystudio-knowledgebase
        transport: stdio
        command: npx
        args: ["-y", "cherrystudio-knowledgebase-mcp"]
    - id: mcp-exa
      name: "@deepseek-ai/dsh-mcp-client"
      config:
        serverName: exa
        transport: streamable-http
        url: "https://mcp.exa.ai/mcp?tools=web_search_exa"
        headers:
          x-api-key: "secret-1"
- insert:
    - id: github
      name: "@deepseek-ai/dsh-mcp-client"
      config:
        serverName: github
        transport: streamable-http
        url: https://api.githubcopilot.com/mcp/
        headers:
          Authorization: Bearer ghp_test
`

describe('parseMcpEntries', () => {
  it('提取 streamable-http + url 的条目，过滤 stdio 与非 mcp 行', () => {
    const entries = parseMcpEntries(patchText)
    expect(entries).toHaveLength(2)
    const exa = entries.find((e) => e.serverName === 'exa')!
    expect(exa.url).toBe('https://mcp.exa.ai/mcp?tools=web_search_exa')
    expect(exa.headers['x-api-key']).toBe('secret-1')
    expect(exa.transport).toBe('streamable-http')
    expect(entries.find((e) => e.serverName === 'github')?.headers.Authorization).toBe(
      'Bearer ghp_test',
    )
    expect(entries.find((e) => e.serverName === 'cherrystudio-knowledgebase')).toBeUndefined()
  })
  it('YAML 解析失败 → 空数组（上层降级 ctx.web）', () => {
    expect(parseMcpEntries('{bad yaml: [')).toEqual([])
  })
  it('空文本 → 空数组', () => {
    expect(parseMcpEntries('')).toEqual([])
  })
  it('忽略非 mcp-client 条目', () => {
    const t = `- insert:
    - id: other-plugin
      name: "@some/other"
      config:
        serverName: x
        transport: streamable-http
        url: "https://x"
`
    expect(parseMcpEntries(t)).toEqual([])
  })
})

describe('searchScore', () => {
  it('exa 精确命名最高分', () => {
    expect(searchScore({ name: 'web_search_exa' })).toBe(50)
  })
  it('通用 web_search / web-search 命名', () => {
    expect(searchScore({ name: 'web_search' })).toBe(40)
    expect(searchScore({ name: 'search_web' })).toBe(40)
  })
  it('search + web 描述', () => {
    expect(searchScore({ name: 'do_search', description: 'search the web' })).toBe(30)
  })
  it('无搜索语义 → 0', () => {
    expect(searchScore({ name: 'read_file' })).toBe(0)
    expect(searchScore({ name: 'list_directory' })).toBe(0)
  })
})

describe('pickSearchTool', () => {
  it('多个搜索工具选最高分', () => {
    const picked = pickSearchTool([
      { name: 'read_file', description: 'read a file' },
      { name: 'web_search_exa', description: 'Search the web' },
      { name: 'generic_search', description: 'do a search' },
    ])
    expect(picked?.name).toBe('web_search_exa')
  })
  it('无搜索工具 → undefined', () => {
    expect(pickSearchTool([{ name: 'read_file' }])).toBeUndefined()
  })
})

describe('SourceCache', () => {
  it('缓存命中与过期', () => {
    let t = 0
    const cache = new SourceCache(10_000, () => t)
    cache.set('u1', { at: 0, sources: [] })
    expect(cache.get('u1')).toBeDefined()
    t = 9_999
    expect(cache.get('u1')).toBeDefined()
    t = 10_001
    expect(cache.get('u1')).toBeUndefined()
  })
})

describe('preselectSearchSource', () => {
  const fakeEntry = (serverName: string, url: string): McpPatchEntry => ({
    id: 'mcp-' + serverName,
    serverName,
    transport: 'streamable-http',
    url,
    headers: {},
  })
  void fakeEntry
  it('候选探测 → 选最高分搜索源', async () => {
    const source = await preselectSearchSource({
      patchText: () =>
        `- insert:
    - id: mcp-a
      name: "${MCP_CLIENT_NAME}"
      config:
        serverName: a
        transport: streamable-http
        url: "https://a"
    - id: mcp-b
      name: "${MCP_CLIENT_NAME}"
      config:
        serverName: b
        transport: streamable-http
        url: "https://b"
`,
      probe: async (url) => {
        if (url === 'https://a') return [{ name: 'read_file' }]
        return [{ name: 'web_search_exa', description: 'Search the web' }]
      },
      cache: new SourceCache(),
    })
    expect(source?.serverName).toBe('b')
    if (source?.kind !== 'mcp-direct') throw new Error('expected mcp-direct source')
    expect(source.toolName).toBe('web_search_exa')
  })
  it('缓存命中跳过探测', async () => {
    let probes = 0
    const deps = {
      patchText: () => patchFor('a', 'https://a'),
      cache: new SourceCache(),
      probe: async () => {
        probes++
        return [{ name: 'web_search' }]
      },
    }
    const first = await preselectSearchSource(deps)
    expect(first?.kind === 'mcp-direct' && first.toolName).toBe('web_search')
    expect(await preselectSearchSource(deps)).toEqual(first)
    expect(probes).toBe(1)
  })
  it('全失败 → undefined', async () => {
    const source = await preselectSearchSource({
      patchText: () =>
        `- insert:
    - id: mcp-a
      name: "${MCP_CLIENT_NAME}"
      config:
        serverName: a
        transport: streamable-http
        url: "https://a"
`,
      probe: async () => {
        throw new Error('down')
      },
      cache: new SourceCache(),
    })
    expect(source).toBeUndefined()
  })
})

/** 单条 mcp-client 条目（preselect 的 patch 文本片段）。 */
function patchFor(serverName: string, url: string): string {
  return `- insert:
    - id: mcp-${serverName}
      name: "${MCP_CLIENT_NAME}"
      config:
        serverName: ${serverName}
        transport: streamable-http
        url: "${url}"
`
}

describe('isRouterMetaTool / routerPair', () => {
  it('识别 find_tools + call_tool 元工具', () => {
    expect(isRouterMetaTool('find_tools')).toBe(true)
    expect(isRouterMetaTool('call_tool')).toBe(true)
    expect(isRouterMetaTool('web_search_exa')).toBe(false)
    expect(routerPair([{ name: 'find_tools' }, { name: 'call_tool' }])).toEqual({
      finder: 'find_tools',
      caller: 'call_tool',
    })
  })
  it('只有其中一个 → 不是聚合 MCP', () => {
    expect(routerPair([{ name: 'find_tools' }])).toBeUndefined()
    expect(routerPair([{ name: 'call_tool' }])).toBeUndefined()
  })
  it('元工具不参与直连搜索评分（否则 find_tools 描述里的 web search 会误导）', () => {
    const picked = pickSearchTool([
      { name: 'find_tools', description: 'Finds tools; Exa: web search…' },
      { name: 'call_tool', description: 'Runs a tool' },
    ])
    expect(picked).toBeUndefined()
  })
})

describe('buildRouterArgs', () => {
  it('query + 必填 objective + numResults（Exa 形态）', () => {
    const args = buildRouterArgs({
      type: 'object',
      properties: {
        query: { type: 'string' },
        objective: { type: 'string' },
        numResults: { type: 'number' },
      },
      required: ['query', 'objective'],
    })
    expect(args).toEqual({
      queryKey: 'query',
      objectiveRequired: true,
      numResultsKey: 'numResults',
    })
  })
  it('objective 非必填时不补', () => {
    const args = buildRouterArgs({
      type: 'object',
      properties: { query: { type: 'string' }, objective: { type: 'string' } },
      required: ['query'],
    })
    expect(args).toEqual({ queryKey: 'query', objectiveRequired: false })
  })
  it('没有查询字段（如只吃 url 的抓取工具）→ null', () => {
    expect(buildRouterArgs({ type: 'object', properties: { url: { type: 'string' } } })).toBeNull()
    expect(buildRouterArgs(undefined)).toBeNull()
  })
})

describe('preselectSearchSource 元工具路由', () => {
  const magpieTools: McpToolInfo[] = [
    { name: 'find_tools', description: 'Tools of Exa (Web search and code search…)' },
    { name: 'call_tool', description: 'Runs a tool of the MCP servers behind this one' },
    { name: 'codegraph_explore', description: 'Explore source' },
    { name: 'memory_search', description: 'Search what is remembered' },
  ]

  it('聚合 MCP 优先走 find_tools/call_tool 路由，而不是直连 memory_search', async () => {
    const source = await preselectSearchSource({
      patchText: () => patchFor('magpie', 'http://127.0.0.1:3425/mcp/magpie/hub/dsh'),
      probe: async () => magpieTools,
      probeRouter: async () => ({
        targetTool: 'Exa__web_search_exa',
        args: { queryKey: 'query', objectiveRequired: true, numResultsKey: 'numResults' },
        score: 40,
      }),
      cache: new SourceCache(),
    })
    expect(source?.kind).toBe('mcp-router')
    if (source?.kind !== 'mcp-router') throw new Error('expected mcp-router source')
    expect(source.finderTool).toBe('find_tools')
    expect(source.callerTool).toBe('call_tool')
    expect(source.targetTool).toBe('Exa__web_search_exa')
    expect(source.args.objectiveRequired).toBe(true)
  })
  it('路由探测失败且无直连搜索工具 → 该端点不出源', async () => {
    const source = await preselectSearchSource({
      patchText: () => patchFor('magpie', 'http://127.0.0.1:1/dead'),
      probe: async () => magpieTools,
      probeRouter: async () => null,
      cache: new SourceCache(),
    })
    expect(source).toBeUndefined()
  })
  it('没有 probeRouter 注入时保持旧行为（直连挑选）', async () => {
    const source = await preselectSearchSource({
      patchText: () => patchFor('exa', 'https://mcp.exa.ai/mcp'),
      probe: async () => [{ name: 'web_search_exa', description: 'Search the web' }],
      cache: new SourceCache(),
    })
    expect(source?.kind).toBe('mcp-direct')
  })
})

describe('preselectSearchSource 多层 patch', () => {
  it('machine 层 + profile 层一起解析（profile 层才是 MCP 实际所在）', async () => {
    const probed: string[] = []
    const source = await preselectSearchSource({
      patchTexts: () => [
        null, // machine 层文件不存在
        patchFor('magpie', 'http://127.0.0.1:3425/mcp/magpie/hub/dsh'),
        null,
      ],
      probe: async (url) => {
        probed.push(url)
        return [{ name: 'web_search_exa', description: 'Search the web' }]
      },
      cache: new SourceCache(),
    })
    expect(probed).toEqual(['http://127.0.0.1:3425/mcp/magpie/hub/dsh'])
    expect(source?.serverName).toBe('magpie')
  })
  it('同一端点出现在多层 → 只探测一次（按 URL 去重）', async () => {
    let probes = 0
    await preselectSearchSource({
      patchTexts: () => [
        patchFor('magpie', 'http://127.0.0.1:3425/mcp/magpie/hub/dsh'),
        patchFor('magpie', 'http://127.0.0.1:3425/mcp/magpie/hub/dsh'),
      ],
      probe: async () => {
        probes++
        return [{ name: 'web_search_exa' }]
      },
      cache: new SourceCache(),
    })
    expect(probes).toBe(1)
  })
  it('多层都无 MCP 条目 → undefined（上层降级 ctx.web）', async () => {
    const source = await preselectSearchSource({
      patchTexts: () => ['- id: ui-theme\n  config: {}\n', null],
      probe: async () => [{ name: 'web_search_exa' }],
      cache: new SourceCache(),
    })
    expect(source).toBeUndefined()
  })
})

it('同一端点保留 Exa、Tavily 和网页工具；非联网工具及不兼容 schema 不入选', async () => {
  const tools = [
    'memory_search',
    'code_search',
    'web_search',
    'tavily-search',
    'web_search_exa',
  ].map((name) => ({
    name,
    description: 'Search the web',
    inputSchema: { properties: { q: { type: 'string' }, max_results: { type: 'integer' } } },
  }))
  const sources = await preselectSearchSources({
    patchText: () => patchFor('mixed', 'https://mixed'),
    probe: async () => [
      ...tools,
      {
        name: 'web_search_advanced',
        inputSchema: { properties: { query: { type: 'string' } }, required: ['query', 'apiKey'] },
      },
    ],
    cache: new SourceCache(),
  })
  expect(sources.map((s) => s.kind === 'mcp-direct' && s.toolName)).toEqual([
    'web_search_exa',
    'tavily-search',
    'web_search',
  ])
  expect(sources[0].args).toEqual({
    queryKey: 'q',
    objectiveRequired: false,
    numResultsKey: 'max_results',
  })
})

it('上层 disabled/remove 覆盖已插入的条目，不探测禁用端点', async () => {
  let count = 0
  for (const override of ['disabled: true', 'remove: true']) {
    expect(
      await preselectSearchSources({
        patchTexts: () => [patchFor('test', 'https://test'), '- id: mcp-test\n  ' + override],
        probe: async () => {
          count++
          return [{ name: 'web_search' }]
        },
        cache: new SourceCache(),
      }),
    ).toEqual([])
  }
  expect(count).toBe(0)
})

it('负缓存限时重试；凭据变化立即重探测', async () => {
  let now = 0
  let key = 'one'
  let count = 0
  const deps = {
    cache: new SourceCache(undefined, () => now),
    patchText: () => patchFor('test', 'https://test') + '        headers: { x-key: ' + key + ' }\n',
    probe: async () => {
      count++
      return count === 1 ? null : [{ name: 'web_search' }]
    },
  }
  expect(await preselectSearchSources(deps)).toEqual([])
  expect(await preselectSearchSources(deps)).toEqual([])
  expect(count).toBe(1)
  now += 60_001
  expect(await preselectSearchSources(deps)).toHaveLength(1)
  key = 'two'
  expect((await preselectSearchSources(deps))[0].headers).toEqual({ 'x-key': 'two' })
  expect(count).toBe(3)
})

it('通用工具只接受网页查询动作，排除保存、删除或历史记录工具', () => {
  for (const name of [
    'delete_web_search',
    'web_search_history',
    'store_web_search',
    'web_search_and_publish',
    'local__web_search',
  ])
    expect(searchScore({ name, description: 'Search the web' })).toBe(0)
  expect(searchScore({ name: 'brave_web_search' })).toBe(40)
})
