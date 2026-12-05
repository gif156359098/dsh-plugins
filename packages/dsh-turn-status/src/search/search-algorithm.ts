import { load } from 'js-yaml'

/** 发现当前配置中可以直连或路由调用的网页搜索工具。 */

export interface McpPatchEntry {
  id: string
  serverName: string
  transport: string
  url?: string
  headers: Record<string, string>
}

export interface McpToolInfo {
  name: string
  description?: string
  /** tools/list 的 inputSchema：元工具路由要靠它构造目标工具的调用参数。 */
  inputSchema?: unknown
}

/** 直连型搜索源：端点自己就暴露搜索工具。 */
export interface McpDirectSource {
  kind: 'mcp-direct'
  serverName: string
  url: string
  headers: Record<string, string>
  args?: RouterCallArgs
  toolName: string
  score: number
}

/** 元工具路由型搜索源（magpie 等聚合 MCP）：find_tools 查工具 → call_tool 执行。 */
export interface McpRouterSource {
  kind: 'mcp-router'
  serverName: string
  url: string
  headers: Record<string, string>
  /** 查询工具清单的元工具名（如 find_tools）。 */
  finderTool: string
  /** 执行任意工具的元工具名（如 call_tool）。 */
  callerTool: string
  /** 被选中的真实搜索工具名（如 Exa__web_search_exa）。 */
  targetTool: string
  args: RouterCallArgs
  score: number
}

export type SearchSource = McpDirectSource | McpRouterSource

/** 目标搜索工具的参数形状（探测时从 inputSchema 推导）。 */
export interface RouterCallArgs {
  /** 承载查询文本的字段名（query / q / keyword …）。 */
  queryKey: string
  /** schema 把 objective 列为必填（Exa 的 web_search_exa 就是这样）⇒ 用查询文本补齐。 */
  objectiveRequired: boolean
  /** 结果条数字段名（schema 里有才写）。 */
  numResultsKey?: string
}

/** 元工具路由探测结果（由 probeRouter 注入，避免算法层依赖 fetch）。 */
export interface RouterProbe {
  targetTool: string
  args: RouterCallArgs
  score: number
}

export interface SearchDetection {
  at: number
  sources: SearchSource[]
}

export const SOURCE_CACHE_TTL_MS = 10 * 60 * 1000
export const MCP_CLIENT_NAME = '@deepseek-ai/dsh-mcp-client'

/** 探测结果缓存（键 = 端点 URL；默认 10 分钟有效，测试可注入 now / 清零）。 */
export class SourceCache {
  private config: string | undefined
  private map = new Map<string, SearchDetection>()

  constructor(
    private ttlMs: number = SOURCE_CACHE_TTL_MS,
    private nowFn: () => number = () => Date.now(),
  ) {}

  /** 当前时间（与过期判定同一来源；写入缓存的时间戳也用它）。 */
  now(): number {
    return this.nowFn()
  }

  /** 配置（含端点身份与凭据）变化，丢弃整个旧候选缓存。 */
  configure(config: string): void {
    if (this.config !== undefined && config !== this.config) this.clear()
    this.config = config
  }

  get(url: string): SearchDetection | undefined {
    const hit = this.map.get(url)
    if (hit === undefined) return undefined
    const ttl = hit.sources.length > 0 ? this.ttlMs : Math.min(this.ttlMs, 30_000)
    if (this.nowFn() - hit.at >= ttl) {
      this.map.delete(url)
      return undefined
    }
    return hit
  }

  set(url: string, detection: SearchDetection): void {
    this.map.set(url, detection)
  }

  clear(): void {
    this.map.clear()
  }
}

type Row = Record<string, unknown>
function record(value: unknown): value is Row {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

/** 合并从低到高的 patch：非 insert 行只覆盖给出的顶层字段（config 整体替换）。 */
function parseLayers(texts: readonly (string | null)[]): McpPatchEntry[] {
  const rows = new Map<string, Row>()
  for (const text of texts) {
    if (!text?.trim()) continue
    let doc: unknown
    try {
      doc = load(text)
    } catch {
      continue
    }
    for (const row of Array.isArray(doc) ? doc : [doc]) {
      if (!record(row)) continue
      if (Array.isArray(row.insert)) {
        // 只处理明确的顶层 insert；未知父组可能被禁用，不绕过宿主探测其子项。
        if (row.id !== undefined) continue
        for (const item of row.insert) {
          if (record(item) && typeof item.id === 'string') rows.set(item.id, item)
        }
        continue
      }
      if (typeof row.id !== 'string') continue
      const existing = rows.get(row.id)
      if (existing && row.name && existing.name !== row.name) continue
      if (row.remove === true) rows.delete(row.id)
      else rows.set(row.id, { ...existing, ...row })
    }
  }
  return Array.from(rows.values()).flatMap((row) => {
    if (row.disabled || row.name !== MCP_CLIENT_NAME || !record(row.config)) return []
    const { serverName, transport, url, headers } = row.config
    if (transport !== 'streamable-http' || typeof url !== 'string' || !/^https?:\/\//i.test(url))
      return []
    return [
      {
        id: String(row.id),
        serverName: typeof serverName === 'string' ? serverName : '',
        transport,
        url,
        headers: record(headers)
          ? Object.fromEntries(
              Object.entries(headers).filter(
                (pair): pair is [string, string] => typeof pair[1] === 'string',
              ),
            )
          : {},
      },
    ]
  })
}

export function parseMcpEntries(patchText: string): McpPatchEntry[] {
  return parseLayers([patchText])
}
/** 聚合 MCP 的「查工具」元工具名（magpie：find_tools）。 */
const ROUTER_FINDER = /^find[_-]?tools$/i
/** 聚合 MCP 的「执行工具」元工具名（magpie：call_tool）。 */
const ROUTER_CALLER = /^call[_-]?tool$/i

/** 该工具名是不是聚合 MCP 的元工具（不应被当作搜索工具本身）。 */
export function isRouterMetaTool(name: string): boolean {
  return ROUTER_FINDER.test(name) || ROUTER_CALLER.test(name)
}

/**
 * 识别聚合 MCP：同时暴露 find_tools 与 call_tool 才算（magpie 模式）。
 * 只认这一对，避免把普通的 call_* 工具误当路由器。
 */
export function routerPair(
  tools: readonly McpToolInfo[],
): { finder: string; caller: string } | undefined {
  const finder = tools.find((t) => ROUTER_FINDER.test(t.name))?.name
  const caller = tools.find((t) => ROUTER_CALLER.test(t.name))?.name
  if (finder === undefined || caller === undefined) return undefined
  return { finder, caller }
}

/** Exa > Tavily > 明确的网页搜索。不能因为后端名字里有 search 就执行。 */
export function searchScore(tool: McpToolInfo): number {
  const full = tool.name.toLowerCase().replaceAll('-', '_')
  const name = full.split('__').at(-1) ?? full
  const desc = (tool.description ?? '').toLowerCase()
  if (
    isRouterMetaTool(name) ||
    /(?:^|_)(?:code|codegraph|memory|filesystem|file|files|repo|repository|github|issue|issues|local|database|fetch|extract|crawl|map|research|advanced_code)(?:_|$)/.test(
      full,
    )
  )
    return 0
  if (name === 'web_search_exa') return 50
  if (name === 'tavily_search' || full === 'tavily__search') return 45
  if (name === 'web_search_advanced_exa') return 48
  if (/^(?:(?:brave|bing|google|duckduckgo)_)?(?:web_search|search_web)$/.test(name)) return 40
  return /^(?:(?:do|internet|online)_)?search$/.test(name) &&
    /search (?:the )?(?:web|internet)|web search|联网搜索/.test(desc)
    ? 30
    : 0
}

export const ROUTER_MIN_SCORE = 30

/** 从 tools/list 结果中选出最优搜索工具；无命中 → undefined。 */
export function pickSearchTool(
  tools: readonly { name: string; description?: string }[],
  minScore = 0,
): { name: string; score: number } | undefined {
  let best: { name: string; score: number } | undefined
  for (const t of tools) {
    // 元工具（find_tools / call_tool）不是搜索入口：它们的描述里常列举后端能力，
    // 直接评分会把聚合 MCP 误判成「自带搜索工具」。路由由 routerPair 单独处理。
    if (isRouterMetaTool(t.name)) continue
    const score = searchScore(t)
    if (score > 0 && score >= minScore && (best === undefined || score > best.score)) {
      best = { name: t.name, score }
    }
  }
  return best
}

/** 目标工具 args 里承载查询文本的候选字段名（按优先级）。 */
const QUERY_KEYS = ['query', 'q', 'keyword', 'searchQuery', 'search_query'] as const
/** 结果条数字段名候选（Exa 用 numResults）。 */
const NUM_RESULTS_KEYS = [
  'numResults',
  'num_results',
  'maxResults',
  'max_results',
  'limit',
  'count',
] as const

function readProperties(inputSchema: unknown): Record<string, unknown> | undefined {
  if (typeof inputSchema !== 'object' || inputSchema === null) return undefined
  const props = (inputSchema as { properties?: unknown }).properties
  if (typeof props !== 'object' || props === null) return undefined
  return props as Record<string, unknown>
}

function readRequired(inputSchema: unknown): string[] {
  if (typeof inputSchema !== 'object' || inputSchema === null) return []
  const required = (inputSchema as { required?: unknown }).required
  if (!Array.isArray(required)) return []
  return required.filter((r): r is string => typeof r === 'string')
}

/**
 * 从目标工具的 inputSchema 推导调用参数形状。没有可识别的查询字段
 * （例如只吃 url 的抓取工具）→ null，说明它不是搜索工具。
 */
export function buildRouterArgs(inputSchema: unknown): RouterCallArgs | null {
  const props = readProperties(inputSchema)
  if (props === undefined) return null
  const accepts = (key: string, types: readonly string[]) => {
    const field = props[key]
    return (
      record(field) &&
      (field.type === undefined || (typeof field.type === 'string' && types.includes(field.type)))
    )
  }
  const queryKey = QUERY_KEYS.find((k) => accepts(k, ['string']))
  if (!queryKey) return null
  const numResultsKey = NUM_RESULTS_KEYS.find((k) => accepts(k, ['integer', 'number']))
  const required = readRequired(inputSchema)
  if (
    required.some(
      (k) =>
        k !== queryKey && k !== numResultsKey && !(k === 'objective' && accepts(k, ['string'])),
    )
  )
    return null
  return {
    queryKey,
    objectiveRequired: required.includes('objective'),
    ...(numResultsKey ? { numResultsKey } : {}),
  }
}

/** 预选依赖（fetch/探测全部注入，纯逻辑可测）。 */
export interface PreselectDeps {
  /** 单层 patch 文本（旧签名，保留兼容）。 */
  patchText?(): string | null
  /** 多层 patch 文本（machine 层 + 各 profile 层）；优先于 patchText。 */
  patchTexts?(): Array<string | null>
  probe(url: string, headers: Record<string, string>): Promise<McpToolInfo[] | null>
  /** 元工具路由探测：对聚合 MCP 用 find_tools 查真实搜索工具。 */
  probeRouter?(
    url: string,
    headers: Record<string, string>,
    finderTool: string,
  ): Promise<RouterProbe | RouterProbe[] | null>
  cache: SourceCache
}

/** 返回有序候选；同分保持配置顺序，不受网络探测响应先后影响。 */
export async function preselectSearchSources(deps: PreselectDeps): Promise<SearchSource[]> {
  const entries = parseLayers(deps.patchTexts?.() ?? [deps.patchText?.() ?? null])
  deps.cache.configure(JSON.stringify(entries))
  const seen = new Set<string>()
  const lists = await Promise.all(
    entries.map(async (entry): Promise<SearchSource[]> => {
      const url = entry.url!
      const key = JSON.stringify([
        url,
        Object.entries(entry.headers).sort(([a], [b]) => a.localeCompare(b)),
      ])
      if (seen.has(key)) return []
      seen.add(key)
      const cached = deps.cache.get(key)
      if (cached) return cached.sources
      const sources: SearchSource[] = []
      const common = { url, headers: entry.headers, serverName: entry.serverName }
      try {
        const tools = (await deps.probe(url, entry.headers)) ?? []
        const pair = routerPair(tools)
        if (pair && deps.probeRouter) {
          const routes = await deps.probeRouter(url, entry.headers, pair.finder).catch(() => null)
          for (const route of Array.isArray(routes) ? routes : routes ? [routes] : []) {
            sources.push({
              ...common,
              kind: 'mcp-router',
              finderTool: pair.finder,
              callerTool: pair.caller,
              targetTool: route.targetTool,
              args: route.args,
              score: route.score,
            })
          }
        }
        for (const tool of tools) {
          const score = searchScore(tool)
          if (!score) continue
          const args = buildRouterArgs(tool.inputSchema)
          // 老端点省略 schema 时，只有明确命名的网页搜索可按 {query} 兼容。
          if (!args && (tool.inputSchema !== undefined || score < 40)) continue
          sources.push({
            ...common,
            kind: 'mcp-direct',
            toolName: tool.name,
            score,
            ...(args ? { args } : {}),
          })
        }
      } catch {
        /* 不可达端点保留短期负缓存 */
      }
      deps.cache.set(key, { at: deps.cache.now(), sources })
      return sources
    }),
  )
  return lists.flat().sort((a, b) => b.score - a.score)
}

export async function preselectSearchSource(
  deps: PreselectDeps,
): Promise<SearchSource | undefined> {
  return (await preselectSearchSources(deps))[0]
}
