import { load } from 'js-yaml'

/**
 * 搜索数据源预选算法（点击「AI 同步价格表」时执行，非报错后回退）：
 * 1. 解析 $DSH_HOME/cordis.patch.yml 的 MCP 服务器条目（js-yaml load；
 *    只关心 streamable-http + url 的远程服务器，stdio 无法直连）。
 * 2. 对每个候选端点做 tools/list 探测（SSE），识别「搜索类」工具——不硬编码
 *    exa：工具名含 search/web-search，或描述含 web search/联网检索等语义。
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
}

export interface SearchSource {
  kind: 'mcp-direct'
  serverName: string
  url: string
  headers: Record<string, string>
  toolName: string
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
 * patch 是 machine-level 用户层：`- insert: [ {id, name, config}, ... ]`
 * 数组；name = @deepseek-ai/dsh-mcp-client；config 含 serverName/transport/
 * url/headers。非 mcp-client 条目忽略；无 url / stdio 跳过（无法直连）；
 * YAML 解析失败 → 空数组（上层降级 ctx.web）。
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

/** 从 tools/list 结果中选出最优搜索工具；无命中 → undefined。 */
export function pickSearchTool(
  tools: readonly { name: string; description?: string }[],
): { name: string; score: number } | undefined {
  let best: { name: string; score: number } | undefined
  for (const t of tools) {
    const score = searchScore(t)
    if (score > 0 && (best === undefined || score > best.score)) {
      best = { name: t.name, score }
    }
  }
  return best
}

/**
 * 预选主流程：解析 patch → 探测各候选（tools/list）→ 选出最优搜索源。
 * 候选拉平后挨个探测（候选数通常 1-3，串行足够；全失败 → undefined，
 * 上层降级 ctx.web）。缓存命中直接复用，不再连接。
 */
export async function preselectSearchSource(deps: {
  patchText(): string | null
  probe(url: string, headers: Record<string, string>): Promise<McpToolInfo[] | null>
  cache: SourceCache
}): Promise<SearchSource | undefined> {
  const patch = deps.patchText()
  if (patch === null) return undefined
  const entries = parseMcpEntries(patch)
  if (entries.length === 0) return undefined

  const results: SearchSource[] = []
  for (const entry of entries) {
    const url = entry.url as string
    const cacheHit = deps.cache.get(url)
    if (cacheHit !== undefined) {
      results.push(...cacheHit.sources)
      continue
    }
    let tools: McpToolInfo[] | null
    try {
      tools = await deps.probe(url, entry.headers)
    } catch {
      tools = null
    }
    if (tools === null) continue
    const picked = pickSearchTool(tools)
    const sources: SearchSource[] =
      picked !== undefined
        ? [
            {
              kind: 'mcp-direct',
              serverName: entry.serverName,
              url,
              headers: entry.headers,
              toolName: picked.name,
              score: picked.score,
            },
          ]
        : []
    // 时间源与 SourceCache 的 now 保持同一来源（测试可注入）；无注入时均用 Date.now()
    deps.cache.set(url, { at: deps.cache.now(), sources })
    results.push(...sources)
  }
  results.sort((a, b) => b.score - a.score)
  return results[0]
}
