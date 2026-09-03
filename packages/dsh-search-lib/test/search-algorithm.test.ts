import { describe, expect, it } from 'vitest'
import {
  MCP_CLIENT_NAME,
  parseMcpEntries,
  pickSearchTool,
  preselectSearchSource,
  searchScore,
  SourceCache,
  type McpPatchEntry,
} from '../src/search-algorithm'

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
    expect(source?.toolName).toBe('web_search_exa')
  })
  it('缓存命中跳过探测', async () => {
    let probes = 0
    const cache = new SourceCache()
    cache.set('https://a', {
      at: cache.now(),
      sources: [
        {
          kind: 'mcp-direct',
          serverName: 'a',
          url: 'https://a',
          headers: {},
          toolName: 'web_search',
          score: 40,
        },
      ],
    })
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
        probes++
        return [{ name: 'web_search' }]
      },
      cache,
    })
    expect(source?.toolName).toBe('web_search')
    expect(probes).toBe(0)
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
