import type { WebFetchResult, WebSearchResult, WebSearchSource } from '@deepseek-ai/dsh-web'
import type { BackendConfig } from '../types.js'
import { BackendError } from './errors.js'
import { asArray, asRecord, ensureOk, parseJson, request, requestJson, textOf } from './http.js'
import { callMcpTool } from './mcp.js'
import type { AdapterContext, SearchAdapter } from './types.js'

const DEFAULT_API_BASE = 'https://api.exa.ai'
const DEFAULT_MCP_ENDPOINT = 'https://mcp.exa.ai/mcp'
const MAX_SUMMARY_CHARS = 1600

function useKeyless(backend: BackendConfig): boolean {
  return backend.apiKey.trim() === ''
}

function cleanExcerpt(value: unknown): string {
  return textOf(value).replace(/\s+/g, ' ').trim()
}

function publishedOf(value: unknown): string | undefined {
  const text = textOf(value).trim()
  if (text === '' || /^n\/a$/i.test(text)) return undefined
  return text
}

function sourcesFromNative(payload: unknown, maxResults: number): WebSearchSource[] {
  const rows = asArray(asRecord(payload).results)
  const sources: WebSearchSource[] = []
  for (const raw of rows) {
    const row = asRecord(raw)
    const url = textOf(row.url).trim()
    if (url === '') continue
    const highlights = Array.isArray(row.highlights)
      ? row.highlights
          .map((h) => textOf(h))
          .filter(Boolean)
          .join('\n')
      : ''
    const text = textOf(row.text)
    const summary = textOf(row.summary) || highlights || text
    const source: WebSearchSource = {
      url,
      title: textOf(row.title).trim() || undefined,
      snippet: cleanExcerpt(summary).slice(0, 240) || undefined,
      summary: summary.trim().slice(0, MAX_SUMMARY_CHARS) || undefined,
      publishedAt: publishedOf(row.publishedDate ?? row.published_date),
    }
    sources.push(source)
    if (sources.length >= maxResults) break
  }
  return sources
}

/** Parse Exa MCP web_search_exa markdown blocks into citeable sources. */
export function parseExaMcpSearch(text: string, maxResults: number): WebSearchSource[] {
  const sources: WebSearchSource[] = []
  const blocks = text
    .split(/\r?\n---\r?\n/)
    .map((block) => block.trim())
    .filter(Boolean)
  for (const block of blocks) {
    const urlMatch = /^URL:\s*(\S+)/m.exec(block)
    const url = urlMatch?.[1]?.trim() ?? ''
    if (!/^https?:\/\//i.test(url)) continue
    const title = /^Title:\s*(.*)$/m.exec(block)?.[1]?.trim() ?? ''
    const published = publishedOf(/^Published:\s*(.*)$/m.exec(block)?.[1])
    const highlightIndex = block.search(/^Highlights:\s*$/m)
    const highlights =
      highlightIndex >= 0
        ? block
            .slice(highlightIndex)
            .replace(/^Highlights:\s*$/m, '')
            .trim()
        : ''
    const source: WebSearchSource = {
      url,
      title: title === '' || /^n\/a$/i.test(title) ? undefined : title,
      snippet: cleanExcerpt(highlights).slice(0, 240) || undefined,
      summary: highlights.slice(0, MAX_SUMMARY_CHARS) || undefined,
      publishedAt: published,
    }
    sources.push(source)
    if (sources.length >= maxResults) break
  }
  if (sources.length > 0) return sources
  // 兜底：至少把文本里的 URL 提取出来
  const urls = text.match(/https?:\/\/[^\s)\]"']+/g) ?? []
  const seen = new Set<string>()
  for (const url of urls) {
    if (seen.has(url)) continue
    seen.add(url)
    sources.push({ url })
    if (sources.length >= maxResults) break
  }
  return sources
}

export const exaAdapter: SearchAdapter = {
  kind: 'exa',

  supports(backend, capability) {
    return capability === 'search' ? backend.search : backend.fetch
  },

  async search(backend, query, maxResults, ctx: AdapterContext): Promise<WebSearchResult> {
    const limit = Math.max(1, maxResults)
    if (useKeyless(backend)) {
      const endpoint = backend.apiKey === '' ? DEFAULT_MCP_ENDPOINT : DEFAULT_MCP_ENDPOINT
      const text = await callMcpTool(
        endpoint,
        'web_search_exa',
        {
          query,
          numResults: limit,
          objective: `Find the most relevant, authoritative web pages for the user's query: ${query}`,
        },
        { timeoutMs: ctx.timeoutMs, signal: ctx.signal },
      )
      return { sources: parseExaMcpSearch(text, limit), truncated: false }
    }
    const payload = await requestJson(
      `${DEFAULT_API_BASE}/search`,
      {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'x-api-key': backend.apiKey },
        body: JSON.stringify({
          query,
          numResults: limit,
          contents: { text: { maxCharacters: MAX_SUMMARY_CHARS } },
        }),
      },
      { timeoutMs: ctx.timeoutMs, signal: ctx.signal },
      'Exa',
    )
    return { sources: sourcesFromNative(payload, limit), truncated: false }
  },

  async fetch(backend, url, ctx: AdapterContext): Promise<WebFetchResult> {
    if (useKeyless(backend)) {
      const text = await callMcpTool(
        DEFAULT_MCP_ENDPOINT,
        'web_fetch_exa',
        { urls: [url], maxCharacters: 30000 },
        { timeoutMs: ctx.timeoutMs, signal: ctx.signal },
      )
      if (text.trim() === '') throw new BackendError('Exa MCP returned no page content', 'target')
      return {
        url,
        statusCode: 200,
        body: { kind: 'text', content: text.trim() },
        truncated: false,
      }
    }
    const res = await request(
      `${DEFAULT_API_BASE}/contents`,
      {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'x-api-key': backend.apiKey },
        body: JSON.stringify({ urls: [url], text: true }),
      },
      { timeoutMs: ctx.timeoutMs, signal: ctx.signal },
    )
    ensureOk(res, 'Exa')
    const payload = parseJson(res, 'Exa')
    const first = asRecord(asArray(asRecord(payload).results)[0])
    const text = textOf(first.text)
    if (text.trim() === '') throw new BackendError('Exa returned no page content', 'target')
    const title = textOf(first.title).trim()
    const content = title === '' ? text : `# ${title}\n\n${text}`
    const statusCode =
      typeof first.statusCode === 'number' && Number.isFinite(first.statusCode)
        ? first.statusCode
        : 200
    return {
      url: textOf(first.url).trim() || url,
      statusCode,
      body: { kind: 'text', content },
      truncated: false,
    }
  },
}
