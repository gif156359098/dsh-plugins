import { load } from 'js-yaml'

/**
 * 搜索数据源预选算法（点击「AI 同步价格表」/「AI 生成」时执行，非报错后回退）：
 * 1. 解析各层 cordis.patch.yml 的 MCP 服务器条目（js-yaml load；只关心
 *    streamable-http + url 的远程服务器，stdio 无法直连）。
 * 2. 对每个候选端点做 tools/list 探测（SSE），识别可用的搜索入口：
 *    - **直连型**：工具名/描述本身带搜索语义（exa 的 web_search_exa 等）；
 *    - **元工具路由型**：聚合 MCP（magpie）只暴露 find_tools / call_tool，
 *      真正的搜索工具藏在路由后面 ⇒ 再用 find_tools 查出目标工具与参数
 *      schema，执行时走 call_tool（见 mcp-search.ts 的 probeRouterSearchSource）。
 * 3. 得分排序选中最优数据源；探测结果缓存（默认 10 分钟），后续点击复用。
 * 纯逻辑：fetch/时间全部可注入，便于测试。
 */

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
  private map = new Map<string, SearchDetection>()

  constructor(
    private ttlMs: number = SOURCE_CACHE_TTL_MS,
    private nowFn: () => number = () => Date.now(),
  ) {}

  /** 当前时间（与过期判定同一来源；写入缓存的时间戳也用它）。 */
  now(): number {
    return this.nowFn()
  }

  get(url: string): SearchDetection | undefined {
    const hit = this.map.get(url)
    if (hit === undefined) return undefined
    if (this.nowFn() - hit.at > this.ttlMs) {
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

/**
 * 解析 cordis.patch.yml 文本 → streamable-http + url 的 MCP 条目。
 * patch 是用户层：`- insert: [ {id, name, config}, ... ]` 数组；name =
 * @deepseek-ai/dsh-mcp-client；config 含 serverName/transport/url/headers。
 * 非 mcp-client 条目忽略；无 url / stdio 跳过（无法直连）；YAML 解析失败
 * → 空数组（上层降级 ctx.web）。
 */
export function parseMcpEntries(patchText: string): McpPatchEntry[] {
  let doc: unknown
  try {
    doc = load(patchText)
  } catch {
    return []
  }
  const rows = Array.isArray(doc) ? doc : null
  if (rows === null) {
    // 单对象形态（少见）：{ insert: [...] } —— 兼容
    const insert =
      typeof doc === 'object' && doc !== null && Array.isArray((doc as { insert?: unknown }).insert)
        ? (doc as { insert: unknown[] }).insert
        : []
    return collectInsertRows(insert)
  }
  return collectInsertRows(rows)
}

function collectInsertRows(rows: readonly unknown[]): McpPatchEntry[] {
  const entries: McpPatchEntry[] = []
  for (const row of rows) {
    if (typeof row !== 'object' || row === null) continue
    const r = row as Record<string, unknown>
    const insert = r.insert
    if (Array.isArray(insert)) {
      entries.push(...collectInsertRows(insert))
      continue
    }
    // 直接条目（非 insert 包裹的独立 mcp 行）：有 id + config 即处理
    if (typeof r.id === 'string' && typeof r.config === 'object' && r.config !== null) {
      const entry = entryFromRow(r)
      if (entry !== undefined) entries.push(entry)
    }
  }
  return entries
}

function entryFromRow(row: Record<string, unknown>): McpPatchEntry | undefined {
  const cfg = row.config as Record<string, unknown>
  const name = typeof row.name === 'string' ? row.name : ''
  if (name !== MCP_CLIENT_NAME) return undefined
  const serverName = typeof cfg.serverName === 'string' ? cfg.serverName : ''
  const transport = typeof cfg.transport === 'string' ? cfg.transport : ''
  const url = typeof cfg.url === 'string' ? cfg.url : undefined
  const headers: Record<string, string> = {}
  if (typeof cfg.headers === 'object' && cfg.headers !== null) {
    for (const [k, v] of Object.entries(cfg.headers as Record<string, unknown>)) {
      if (typeof v === 'string') headers[k] = v
    }
  }
  // 只保留可直连的远程服务器
  if (transport === 'streamable-http' && url !== undefined && url.length > 0) {
    return { id: String(row.id ?? ''), serverName, transport, url, headers }
  }
  return undefined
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

/**
 * 搜索类工具识别：不硬编码 exa，识别通用搜索语义。
 * 得分规则（高者优先）：
 *  - 工具名精确 web_search_exa            → 50（exa 官方命名，确定性强）
 *  - 工具名含 web_search / web-search     → 40
 *  - 工具名含 search 且描述含 web/联网     → 30
 *  - 工具名含 search                      → 20
 *  - 描述含 web search / search the web   → 10
 */
export function searchScore(tool: McpToolInfo): number {
  const name = tool.name.toLowerCase()
  const desc = (tool.description ?? '').toLowerCase()
  if (name === 'web_search_exa') return 50
  // web_search / search_web / web-search：web 与 search 相邻（任意顺序，下划线/连字符/空）
  if (/(^|[_-])web[_-]?search([_-]|$)/.test(name) || /(^|[_-])search[_-]?web([_-]|$)/.test(name)) {
    return 40
  }
  if (name.includes('search') && /web|internet|联网/.test(desc)) return 30
  if (name.includes('search')) return 20
  if (/web search|search the web|联网搜索|web检索/.test(desc)) return 10
  return 0
}

/**
 * 聚合 MCP 回退直连挑选时的最低分：只接受名字里明确带 web_search 语义的
 * 工具（40 分起）。20/30 分的 memory_search、codegraph 之类不是联网搜索，
 * 路由失败时拿它们去生成只会喂错资料。
 */
export const ROUTER_MIN_SCORE = 40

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
const NUM_RESULTS_KEYS = ['numResults', 'num_results', 'maxResults', 'max_results'] as const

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
  const keys = Object.keys(props)
  const queryKey = QUERY_KEYS.find((k) => keys.includes(k))
  if (queryKey === undefined) return null
  const numResultsKey = NUM_RESULTS_KEYS.find((k) => keys.includes(k))
  return {
    queryKey,
    objectiveRequired:
      keys.includes('objective') && readRequired(inputSchema).includes('objective'),
    ...(numResultsKey !== undefined ? { numResultsKey } : {}),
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
  probeRouter?(url: string, headers: Record<string, string>): Promise<RouterProbe | null>
  cache: SourceCache
}

/**
 * 预选主流程：解析 patch → 探测各候选（tools/list）→ 选出最优搜索源。
 * 候选拉平后**并行**探测（各层 profile 可能各带服务器，串行会把最坏时延
 * 叠加到几十秒；探测结果缓存 10 分钟，后续点击零成本）。全失败 →
 * undefined，上层降级 ctx.web。
 */
export async function preselectSearchSource(
  deps: PreselectDeps,
): Promise<SearchSource | undefined> {
  const texts =
    deps.patchTexts !== undefined
      ? deps.patchTexts()
      : deps.patchText !== undefined
        ? [deps.patchText()]
        : []
  const entries: McpPatchEntry[] = []
  for (const text of texts) {
    if (typeof text !== 'string' || text.trim() === '') continue
    entries.push(...parseMcpEntries(text))
  }
  // 同一端点可能在多层出现（machine 层 + profile 层）：按 URL 去重，先出现者优先
  const seen = new Set<string>()
  const unique = entries.filter((entry) => {
    const url = entry.url as string
    if (seen.has(url)) return false
    seen.add(url)
    return true
  })
  if (unique.length === 0) return undefined

  const results: SearchSource[] = []
  await Promise.all(
    unique.map(async (entry) => {
      const url = entry.url as string
      const cacheHit = deps.cache.get(url)
      if (cacheHit !== undefined) {
        results.push(...cacheHit.sources)
        return
      }
      let tools: McpToolInfo[] | null
      try {
        tools = await deps.probe(url, entry.headers)
      } catch {
        tools = null
      }
      if (tools === null) return
      const sources: SearchSource[] = []
      // 聚合 MCP 优先走路由：它的 find_tools 描述里列举了后端搜索能力，
      // 而 tools/list 里的工具（memory_search、codegraph_explore…）都不是
      // 真正的联网搜索入口，直接挑会挑错。
      const pair = routerPair(tools)
      if (pair !== undefined && deps.probeRouter !== undefined) {
        let route: RouterProbe | null = null
        try {
          route = await deps.probeRouter(url, entry.headers)
        } catch {
          route = null
        }
        if (route !== null) {
          sources.push({
            kind: 'mcp-router',
            serverName: entry.serverName,
            url,
            headers: entry.headers,
            finderTool: pair.finder,
            callerTool: pair.caller,
            targetTool: route.targetTool,
            args: route.args,
            score: route.score,
          })
        }
      }
      if (sources.length === 0) {
        // 聚合 MCP 的路由没给出搜索工具时，只有明确带 web_search 语义的
        // 直连工具才算数（见 ROUTER_MIN_SCORE）
        const picked = pickSearchTool(tools, pair !== undefined ? ROUTER_MIN_SCORE : 0)
        if (picked !== undefined) {
          sources.push({
            kind: 'mcp-direct',
            serverName: entry.serverName,
            url,
            headers: entry.headers,
            toolName: picked.name,
            score: picked.score,
          })
        }
      }
      // 时间源与 SourceCache 的 now 保持同一来源（测试可注入）；无注入时均用 Date.now()
      deps.cache.set(url, { at: deps.cache.now(), sources })
      results.push(...sources)
    }),
  )
  results.sort((a, b) => b.score - a.score)
  return results[0]
}
