import type { WebFetchResult, WebSearchResult, WebSearchSource } from '@deepseek-ai/dsh-web'
import type { BackendConfig, RemoteUsage } from '../types.js'
import { BackendError } from './errors.js'
import {
  asArray,
  asRecord,
  ensureOk,
  numberOrUndefined,
  parseJson,
  request,
  requestJson,
  textOf,
} from './http.js'
import type { AdapterContext, SearchAdapter } from './types.js'

const BASE = 'https://api.tavily.com'
const MAX_SUMMARY_CHARS = 1600

function authHeaders(backend: BackendConfig): Record<string, string> {
  const key = backend.apiKey.trim()
  if (key !== '') return { authorization: `Bearer ${key}` }
  return { 'x-tavily-access-mode': 'keyless' }
}

function clean(value: string): string {
  return value.replace(/\s+/g, ' ').trim()
}

function publishedOf(value: unknown): string | undefined {
  const text = textOf(value).trim()
  return text === '' ? undefined : text
}

export const tavilyAdapter: SearchAdapter = {
  kind: 'tavily',

  supports(backend, capability) {
    return capability === 'search' ? backend.search : backend.fetch
  },

  async search(backend, query, maxResults, ctx: AdapterContext): Promise<WebSearchResult> {
    const limit = Math.max(1, maxResults)
    const payload = await requestJson(
      `${BASE}/search`,
      {
        method: 'POST',
        headers: { 'content-type': 'application/json', ...authHeaders(backend) },
        body: JSON.stringify({
          query,
          max_results: limit,
          search_depth: 'basic',
          include_answer: false,
        }),
      },
      { timeoutMs: ctx.timeoutMs, signal: ctx.signal },
      'Tavily',
    )
    const rows = asArray(asRecord(payload).results)
    const sources: WebSearchSource[] = []
    for (const raw of rows) {
      const row = asRecord(raw)
      const url = textOf(row.url).trim()
      if (url === '') continue
      const content = textOf(row.content).trim()
      sources.push({
        url,
        title: textOf(row.title).trim() || undefined,
        snippet: clean(content).slice(0, 240) || undefined,
        summary: content.slice(0, MAX_SUMMARY_CHARS) || undefined,
        publishedAt: publishedOf(row.published_date ?? row.publishedDate),
      })
      if (sources.length >= limit) break
    }
    return { sources, truncated: false }
  },

  async fetch(backend, url, ctx: AdapterContext): Promise<WebFetchResult> {
    const payload = await requestJson(
      `${BASE}/extract`,
      {
        method: 'POST',
        headers: { 'content-type': 'application/json', ...authHeaders(backend) },
        body: JSON.stringify({ urls: [url], extract_depth: 'basic', format: 'markdown' }),
      },
      { timeoutMs: ctx.timeoutMs, signal: ctx.signal },
      'Tavily',
    )
    const record = asRecord(payload)
    const first = asRecord(asArray(record.results)[0])
    const content = textOf(first.raw_content)
    if (content.trim() !== '') {
      return {
        url: textOf(first.url).trim() || url,
        statusCode: 200,
        body: { kind: 'text', content },
        truncated: false,
      }
    }
    const failed = asRecord(asArray(record.failed_results)[0])
    const reason = textOf(failed.error).trim()
    throw new BackendError(
      `Tavily could not extract ${url}${reason === '' ? '' : `: ${reason}`}`,
      'target',
    )
  },

  async usage(backend, ctx: AdapterContext): Promise<RemoteUsage | null> {
    if (backend.apiKey.trim() === '') return null
    const res = await request(
      `${BASE}/usage`,
      { method: 'GET', headers: { authorization: `Bearer ${backend.apiKey.trim()}` } },
      { timeoutMs: Math.min(ctx.timeoutMs, 8000), signal: ctx.signal },
    )
    ensureOk(res, 'Tavily')
    const payload = asRecord(parseJson(res, 'Tavily'))
    const key = asRecord(payload.key)
    const account = asRecord(payload.account)
    const limit = numberOrUndefined(key.limit) ?? numberOrUndefined(account.plan_limit)
    const used = numberOrUndefined(key.usage) ?? numberOrUndefined(account.plan_usage)
    if (limit === undefined || limit <= 0) return null
    const usage = used ?? 0
    return { remaining: Math.max(0, limit - usage), limit, used: usage }
  },
}
