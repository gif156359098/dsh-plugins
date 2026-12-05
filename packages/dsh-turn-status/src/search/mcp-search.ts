/** MCP Streamable HTTP 客户端：探测工具、执行网页搜索、解析真实来源。 */
import {
  buildRouterArgs,
  isRouterMetaTool,
  ROUTER_MIN_SCORE,
  searchScore,
  type McpToolInfo,
  type RouterProbe,
  type SearchSource,
} from './search-algorithm.js'

/** 搜索结果条目（url/title/摘要）；与 search-algorithm 的 SearchSource（预选数据源）区分。 */
export interface SearchResult {
  url: string
  title?: string
  snippet?: string
}

export interface McpRawResponse {
  status: number
  body: AsyncIterable<Uint8Array> | null
  headers: { get(name: string): string | null }
}

export interface McpFetchDeps {
  fetch?(
    url: string,
    init: {
      method: string
      headers: Record<string, string>
      body: string
      signal?: AbortSignal
    },
  ): Promise<McpRawResponse>
  timeoutMs?: number
  maxBytes?: number
}

/** 默认超时与字节上限。 */
export const MCP_TIMEOUT_MS = 15_000
export const MCP_MAX_BYTES = 2 * 1024 * 1024

type Obj = Record<string, unknown>
function object(value: unknown): value is Obj {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function json(text: string): unknown {
  try {
    return JSON.parse(text)
  } catch {
    return undefined
  }
}

/** 一个 SSE 事件可以有多个 data 字段，按规范用换行拼接。 */
function eventData(frame: string): unknown {
  const fields = frame.split(/\r?\n/).filter((line) => line.startsWith('data:'))
  return json(fields.map((line) => line.slice(5).replace(/^ /, '')).join('\n'))
}

export function parseSseData(text: string): unknown[] {
  const single = json(text)
  if (single !== undefined) return [single]
  return text
    .split(/\r?\n\r?\n/)
    .map(eventData)
    .filter((value) => value !== undefined)
}

/** 只接收本次请求 id 对应的 result/error；通知和其他调用可在同一流上交错。 */
export async function mcpCall(
  deps: McpFetchDeps,
  url: string,
  headers: Record<string, string>,
  payload: Record<string, unknown>,
): Promise<string> {
  const maxBytes = deps.maxBytes ?? MCP_MAX_BYTES
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), deps.timeoutMs ?? MCP_TIMEOUT_MS)
  const matches = (value: unknown): boolean =>
    object(value) &&
    value.id === payload.id &&
    value.id !== undefined &&
    ('result' in value || 'error' in value)
  try {
    if (!deps.fetch) throw new Error('fetch not provided')
    const response = await deps.fetch(url, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Accept: 'application/json, text/event-stream',
        ...headers,
      },
      body: JSON.stringify(payload),
      signal: controller.signal,
    })
    if (response.status !== 200) throw new Error('MCP endpoint HTTP ' + response.status)
    if (!response.body) throw new Error('Missing MCP response body')
    const decoder = new TextDecoder()
    const asJson = response.headers.get('content-type')?.includes('application/json')
    let received = 0
    let pending = ''
    let scanFrom = 0
    for await (const chunk of response.body) {
      received += chunk.byteLength
      if (received > maxBytes) throw new Error('MCP response exceeds byte limit')
      pending += decoder.decode(chunk, { stream: true })
      if (asJson) continue
      // 只扫描新增数据（含上一块最后三个字符，分隔符可能被切开）。
      const boundary = /\r?\n\r?\n/g
      boundary.lastIndex = scanFrom
      let match: RegExpExecArray | null
      while ((match = boundary.exec(pending)) !== null) {
        const event = eventData(pending.slice(0, match.index))
        // 提前 return 会让原生 ReadableStream 的异步迭代器 cancel。此处抢先 abort
        // 会让迭代器的清理抛 AbortError，覆盖已匹配的返回值。
        if (matches(event)) return JSON.stringify(event)
        pending = pending.slice(boundary.lastIndex)
        boundary.lastIndex = 0
      }
      scanFrom = Math.max(0, pending.length - 3)
    }
    const value = json(pending + decoder.decode())
    if (matches(value)) return JSON.stringify(value)
    throw new Error('Missing matching MCP response')
  } catch (err) {
    if (controller.signal.aborted) throw new Error('MCP endpoint timed out')
    throw err
  } finally {
    clearTimeout(timer)
    controller.abort()
  }
}

/** 直连工具和聚合工具使用相同的描述符。保留 schema 供调用时检查参数。 */
function toolInfos(value: unknown): McpToolInfo[] | null {
  if (!Array.isArray(value)) return null
  return value.flatMap((tool) => {
    if (!object(tool) || typeof tool.name !== 'string') return []
    return [
      {
        name: tool.name,
        description: typeof tool.description === 'string' ? tool.description : undefined,
        inputSchema: tool.inputSchema,
      },
    ]
  })
}

export function parseToolList(text: string): McpToolInfo[] | null {
  for (const data of parseSseData(text)) {
    if (!object(data)) continue
    if (data.error !== undefined) return null
    if (object(data.result)) return toolInfos(data.result.tools)
  }
  return null
}

/** tools/list 探测（fetch 可注入；失败抛错由上层捕获降级）。 */
export function probeMcpTools(
  deps: McpFetchDeps,
  url: string,
  headers: Record<string, string>,
): Promise<McpToolInfo[] | null> {
  return mcpCall(deps, url, headers, {
    jsonrpc: '2.0',
    id: 1,
    method: 'tools/list',
    params: {},
  }).then((text) => parseToolList(text))
}

function callResult(text: string): Obj | null {
  for (const data of parseSseData(text)) {
    if (!object(data)) continue
    if (data.error !== undefined)
      throw new Error(
        object(data.error) && typeof data.error.message === 'string'
          ? data.error.message
          : 'MCP call error',
      )
    if (object(data.result)) {
      if (data.result.isError === true) throw new Error('MCP tool reported an error')
      return data.result
    }
  }
  return null
}

function contentTexts(result: Obj): string[] {
  return Array.isArray(result.content)
    ? result.content.flatMap((item) =>
        object(item) && typeof item.text === 'string' && item.text.trim() ? [item.text] : [],
      )
    : []
}

export function parseCallTexts(text: string): string[] | null {
  const result = callResult(text)
  return result && Array.isArray(result.content) ? contentTexts(result) : null
}

async function callTool(
  deps: McpFetchDeps,
  url: string,
  headers: Record<string, string>,
  toolName: string,
  args: Record<string, unknown>,
): Promise<Obj> {
  const result = callResult(
    await mcpCall(deps, url, headers, {
      jsonrpc: '2.0',
      id: 2,
      method: 'tools/call',
      params: { name: toolName, arguments: args },
    }),
  )
  if (!result) throw new Error('MCP tool call produced no tool result')
  return result
}

export async function callToolTexts(
  deps: McpFetchDeps,
  url: string,
  headers: Record<string, string>,
  toolName: string,
  args: Record<string, unknown>,
): Promise<string[]> {
  return contentTexts(await callTool(deps, url, headers, toolName, args))
}

/**
 * MCP 直连搜索 → sources。
 * 搜索结果文本通常是「Title: xxx \n URL: xxx \n Highlights: ...」格式；
 * 解析出 url（第一行 URL: / https://）与 title，snippet 取 Highlights 片段。
 * 解析不出结构化字段时整段作为 snippet（LLM 仍可用）。
 */
export function callSearchTool(
  deps: McpFetchDeps,
  url: string,
  headers: Record<string, string>,
  toolName: string,
  query: string,
): Promise<string[]> {
  return callToolTexts(deps, url, headers, toolName, { query })
}

/** find_tools 的查询词：聚合 MCP 一般按名称/描述做模糊匹配。 */
export const ROUTER_SEARCH_QUERY = 'web search'

/**
 * 解析 find_tools 的返回文本 → 工具清单。
 * magpie 的返回形如「Run one with call_tool, …\n[ {\"name\":…, \"inputSchema\":…} ]」
 * （前缀说明 + 一个 JSON 数组），故取首个 '[' 到末个 ']' 的切片解析；不是 JSON
 * 或没有工具 → null。inputSchema 保留，供 buildRouterArgs 推导参数形状。
 */
export function parseRouterToolList(texts: readonly string[]): McpToolInfo[] | null {
  for (const text of texts) {
    const start = text.indexOf('[')
    const end = text.lastIndexOf(']')
    if (start < 0 || end <= start) continue
    const tools = toolInfos(json(text.slice(start, end + 1)))
    if (tools?.length) return tools
  }
  return null
}

/**
 * 聚合 MCP 的路由探测：find_tools 查「web search」→ 选最优搜索工具 →
 * 从它的 inputSchema 推导调用参数形状。用于 preselectSearchSource 的
 * probeRouter 注入；失败（端点不可达/没有搜索工具/无查询字段）→ null。
 */
export async function probeRouterSearchSources(
  deps: McpFetchDeps,
  url: string,
  headers: Record<string, string>,
  finderTool = 'find_tools',
): Promise<RouterProbe[]> {
  const texts = await callToolTexts(deps, url, headers, finderTool, { query: ROUTER_SEARCH_QUERY })
  return (parseRouterToolList(texts) ?? [])
    .flatMap((tool) => {
      const score = searchScore(tool)
      const args = buildRouterArgs(tool.inputSchema)
      return !isRouterMetaTool(tool.name) && score >= ROUTER_MIN_SCORE && args
        ? [{ targetTool: tool.name, score, args }]
        : []
    })
    .sort((a, b) => b.score - a.score)
}

export async function probeRouterSearchSource(
  deps: McpFetchDeps,
  url: string,
  headers: Record<string, string>,
  finderTool = 'find_tools',
): Promise<RouterProbe | null> {
  return (await probeRouterSearchSources(deps, url, headers, finderTool))[0] ?? null
}

/**
 * 单条 source 的摘要上限（字符）。按「每条结果」独立计算：一条结果再长也不会
 * 吃掉后续结果的预算（此前整段截断 2000 字符，exa 一次返回 10 条结果时后 8 条
 * 全部被丢弃，实测 payload 16842 字符只送进 11.9%）。
 */
export const MAX_SNIPPET_CHARS = 2000

/** 行级结果头：Title: / URL:（exa 等搜索工具每条结果以这两行起头）。 */
const TITLE_LINE = /^\s*Title:\s*(.*)$/i
const URL_LINE = /^\s*URL:\s*(\S+)/i
/** 回退路径沿用旧的宽松匹配（整段视作一条 source）。 */
const URL_ANY = /URL:\s*(https?:\/\/\S+)/i
const TITLE_ANY = /Title:\s*(.+)/i

interface ResultBlock {
  title?: string
  url?: string
  body: string
}

/**
 * 把一段搜索文本按结果块切分。搜索工具常把多条结果放进**同一段** content
 * 文本（每条以 Title: 起头），只有一段一条结果时才返回空数组——调用方据此
 * 回退到「整段一条 source」的旧行为。
 */
function splitResultBlocks(text: string): ResultBlock[] {
  const lines = text.split(/\r?\n/)
  const titleAt: number[] = []
  const urlAt: number[] = []
  for (let i = 0; i < lines.length; i++) {
    if (TITLE_LINE.test(lines[i])) titleAt.push(i)
    else if (URL_LINE.test(lines[i])) urlAt.push(i)
  }
  // 优先按 Title 行切分；工具不输出 Title 时退化为按 URL 行切分
  const starts = titleAt.length > 1 ? titleAt : urlAt.length > 1 ? urlAt : []
  if (starts.length <= 1) return []
  const blocks: ResultBlock[] = []
  for (let i = 0; i < starts.length; i++) {
    const from = starts[i]
    const to = i + 1 < starts.length ? starts[i + 1] : lines.length
    const chunk = lines.slice(from, to)
    const title = chunk
      .map((l) => TITLE_LINE.exec(l))
      .find((m) => m !== null)?.[1]
      ?.trim()
    const url = chunk.map((l) => URL_LINE.exec(l)).find((m) => m !== null)?.[1]
    blocks.push({
      title: title !== undefined && title !== '' ? title : undefined,
      url,
      body: chunk.join('\n').trim(),
    })
  }
  return blocks
}

function sourceUrl(raw: unknown): string {
  if (typeof raw !== 'string' || !/^https?:\/\//i.test(raw.trim())) return ''
  try {
    const value = new URL(raw)
    return value.username || value.password ? '' : raw.trim()
  } catch {
    return ''
  }
}

/** Tavily / Exa 也会把 JSON 返回在 content[].text 中。空结果集同样有意义。 */
function structuredSources(value: unknown): SearchResult[] | undefined {
  if (object(value) && (value.isError === true || value.error))
    throw new Error('MCP search returned an error')
  const rows = Array.isArray(value)
    ? value
    : object(value)
      ? (value.results ?? value.sources)
      : undefined
  if (!Array.isArray(rows)) return undefined
  return rows.flatMap((row) => {
    if (!object(row)) return []
    const url = sourceUrl(row.url ?? row.link)
    const title = typeof row.title === 'string' ? row.title.trim() : undefined
    const text = [
      row.content,
      row.snippet,
      row.text,
      row.description,
      row.raw_content,
      row.summary,
      Array.isArray(row.highlights)
        ? row.highlights.filter((item) => typeof item === 'string').join('\n')
        : undefined,
    ].find((part): part is string => typeof part === 'string' && Boolean(part.trim()))
    return url || title || text
      ? [{ url, title, snippet: text?.trim().slice(0, MAX_SNIPPET_CHARS) }]
      : []
  })
}

export function searchTextToSources(texts: readonly string[]): SearchResult[] {
  return texts.flatMap((text) => {
    if (!text.trim() || /^no (?:search )?results(?: found)?[.!]?$/i.test(text.trim())) return []
    const parsed = json(text)
    if (object(parsed) || Array.isArray(parsed)) return structuredSources(parsed) ?? []
    const blocks = splitResultBlocks(text)
    if (blocks.length)
      return blocks.map((block) => ({
        url: sourceUrl(block.url),
        title: block.title,
        snippet: block.body.slice(0, MAX_SNIPPET_CHARS),
      }))
    return [
      {
        url: sourceUrl(
          URL_ANY.exec(text)?.[1] ??
            /\[[^\]]+\]\((https?:\/\/[^\s)]+)\)/i.exec(text)?.[1] ??
            /^(https?:\/\/\S+)$/im.exec(text)?.[1],
        ),
        title: TITLE_ANY.exec(text)?.[1]?.trim(),
        snippet: text.trim().slice(0, MAX_SNIPPET_CHARS),
      },
    ]
  })
}

export interface McpSearchOptions {
  maxResults?: number
}

export async function mcpSearch(
  deps: McpFetchDeps,
  source: SearchSource,
  query: string,
  options?: McpSearchOptions,
): Promise<SearchResult[]> {
  const schema = source.args
  const args: Record<string, unknown> = { [schema?.queryKey ?? 'query']: query }
  if (schema?.objectiveRequired) args.objective = query
  if (schema?.numResultsKey && options?.maxResults !== undefined)
    args[schema.numResultsKey] = options.maxResults
  const result =
    source.kind === 'mcp-direct'
      ? await callTool(deps, source.url, source.headers, source.toolName, args)
      : await callTool(deps, source.url, source.headers, source.callerTool, {
          name: source.targetTool,
          arguments: args,
        })
  const structured = structuredSources(result.structuredContent)
  return structured ?? searchTextToSources(contentTexts(result))
}
