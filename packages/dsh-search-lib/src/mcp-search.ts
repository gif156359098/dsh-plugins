/**
 * MCP 直连搜索执行器（配合 search-algorithm 的预选结果）：
 * - probe(url, headers)：tools/list（SSE）→ 工具清单（识别搜索类输入）
 * - search(url, headers, toolName, query)：tools/call → 文本结果 →
 *   SyncPriceSource[]（从搜索结果文本提取 标题/URL/摘要）
 * SSE 解析：响应为 text/event-stream，每事件 `event: message\ndata: {...}`；
 * data 行 JSON 含 `result`（MCP 成功）或 `error`（MCP 错误信封）。
 * 超时/字节上限兜底：端点不结束流时截断解析已有 data 行。
 * fetch 可注入（测试），生产用全局 fetch（Node 18+）。
 */
import type { McpToolInfo } from './search-algorithm.js'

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

/** 发起一次 MCP JSON-RPC（SSE）并收集全部响应文本。 */
export async function mcpCall(
  deps: McpFetchDeps,
  url: string,
  headers: Record<string, string>,
  payload: Record<string, unknown>,
): Promise<string> {
  const timeoutMs = deps.timeoutMs ?? MCP_TIMEOUT_MS
  const maxBytes = deps.maxBytes ?? MCP_MAX_BYTES
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), timeoutMs)
  try {
    if (deps.fetch === undefined) {
      throw new Error('fetch not provided')
    }
    const response: McpRawResponse = await deps.fetch(url, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Accept: 'application/json, text/event-stream',
        ...headers,
      },
      body: JSON.stringify(payload),
      signal: controller.signal,
    })
    if (response.status !== 200) {
      throw new Error('MCP endpoint HTTP ' + response.status)
    }
    // SSE 流收集：直到连接关闭 / 超时 / 字节上限
    let text = ''
    if (response.body !== null) {
      for await (const chunk of response.body) {
        text += new TextDecoder().decode(chunk as Uint8Array, { stream: true })
        if (text.length > maxBytes) {
          controller.abort()
          break
        }
      }
    }
    return text
  } catch (err) {
    if (err instanceof Error && err.name === 'AbortError') {
      throw new Error('MCP endpoint timed out')
    }
    throw err instanceof Error ? err : new Error(String(err))
  } finally {
    clearTimeout(timer)
  }
}

/** 解析 SSE 文本：提取每个 data: 事件行，返回 JSON 值数组（容忍非 data 行/注释）。 */
export function parseSseData(text: string): unknown[] {
  const out: unknown[] = []
  const lines = text.split(/\r?\n/)
  for (const line of lines) {
    if (!line.startsWith('data:')) continue
    const payload = line.slice(5).trim()
    if (payload === '') continue
    // SSE 多行 data（分隔的数据段可拼接）：这里每行独立解析（MCP 端点通常单行 JSON）
    try {
      out.push(JSON.parse(payload))
    } catch {
      // 非 JSON data 行（如 [DONE]）忽略
    }
  }
  return out
}

/** 从 MCP tools/list 响应文本提取工具清单（[name, description] 丢弃陌生字段）。 */
export function parseToolList(text: string): McpToolInfo[] | null {
  for (const data of parseSseData(text)) {
    const obj = data as { result?: { tools?: unknown[] } } | { error?: unknown }
    if (typeof obj !== 'object' || obj === null) continue
    const result = (obj as { result?: { tools?: unknown[] } }).result
    if (result !== undefined && Array.isArray(result.tools)) {
      const tools: McpToolInfo[] = []
      for (const t of result.tools) {
        const tool = t as { name?: unknown; description?: unknown }
        if (typeof tool.name !== 'string') continue
        tools.push({
          name: tool.name,
          description: typeof tool.description === 'string' ? tool.description : undefined,
        })
      }
      return tools
    }
    if ((obj as { error?: unknown }).error !== undefined) return null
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

export interface McpSearchResult {
  content: { text?: string }[]
}

/** 解析 tools/call 响应：提取 content[].text 数组（可多个）。 */
export function parseCallTexts(text: string): string[] | null {
  for (const data of parseSseData(text)) {
    const obj = data as { result?: { content?: unknown[] } } | { error?: unknown }
    if (typeof obj !== 'object' || obj === null) continue
    const result = (obj as { result?: { content?: unknown[] } }).result
    if (result !== undefined && Array.isArray(result.content)) {
      return result.content
        .map((c) => (c as { text?: unknown }).text)
        .filter((t): t is string => typeof t === 'string' && t.length > 0)
    }
    const err = (obj as { error?: { message?: string } }).error
    if (err !== undefined) {
      const msg = (err as { message?: string }).message
      throw new Error(typeof msg === 'string' ? msg : 'MCP call error')
    }
  }
  return null
}

/**
 * MCP 搜索调用 → SyncPriceSource[]。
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
  return mcpCall(deps, url, headers, {
    jsonrpc: '2.0',
    id: 2,
    method: 'tools/call',
    params: { name: toolName, arguments: { query } },
  }).then((text) => {
    const texts = parseCallTexts(text)
    if (texts === null) throw new Error('MCP search call produced no tool result')
    return texts
  })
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

/**
 * 从搜索结果文本提取 sources：单段文本含多条结果时**逐条切分**，每条独立限长
 * （见 {@link MAX_SNIPPET_CHARS}）；单条结果或无结构文本保持「整段一条 source」。
 */
export function searchTextToSources(texts: readonly string[]): SearchResult[] {
  const sources: SearchResult[] = []
  for (const text of texts) {
    const blocks = splitResultBlocks(text)
    if (blocks.length === 0) {
      const urlMatch = URL_ANY.exec(text)
      const titleMatch = TITLE_ANY.exec(text)
      sources.push({
        url: urlMatch?.[1] ?? 'https://mcp-search.local',
        title: titleMatch?.[1]?.trim() ?? undefined,
        snippet: text.slice(0, MAX_SNIPPET_CHARS),
      })
      continue
    }
    for (const block of blocks) {
      sources.push({
        url: block.url ?? 'https://mcp-search.local',
        title: block.title,
        snippet: block.body.slice(0, MAX_SNIPPET_CHARS),
      })
    }
  }
  return sources
}

/** 便捷入口：一次调用返回 sources（供 sync-prices 的 search 依赖）。 */
export async function mcpSearch(
  deps: McpFetchDeps,
  source: { url: string; headers: Record<string, string>; toolName: string },
  query: string,
): Promise<SearchResult[]> {
  const texts = await callSearchTool(deps, source.url, source.headers, source.toolName, query)
  return searchTextToSources(texts)
}
