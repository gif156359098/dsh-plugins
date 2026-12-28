import type { WebFetchResult, WebSearchResult, WebSearchSource } from '@deepseek-ai/dsh-web'
import { BackendError } from './errors.js'
import { asArray, asRecord, requestJson, textOf } from './http.js'
import type { AdapterContext, SearchAdapter } from './types.js'

const SEARCH_URL = 'https://api.search.tinyfish.ai'
const FETCH_URL = 'https://api.fetch.tinyfish.ai'

function keyOf(backend: { apiKey: string }): string {
  return backend.apiKey.trim()
}

function clean(value: string): string {
  return value.replace(/\s+/g, ' ').trim()
}

export const tinyfishAdapter: SearchAdapter = {
  kind: 'tinyfish',

  supports(backend, capability) {
    if (keyOf(backend) === '') return false
    return capability === 'search' ? backend.search : backend.fetch
  },

  async search(backend, query, maxResults, ctx: AdapterContext): Promise<WebSearchResult> {
    const url = `${SEARCH_URL}?query=${encodeURIComponent(query)}`
    const payload = await requestJson(
      url,
      { method: 'GET', headers: { 'x-api-key': keyOf(backend), accept: 'application/json' } },
      { timeoutMs: ctx.timeoutMs, signal: ctx.signal },
      'TinyFish',
    )
    const rows = asArray(asRecord(payload).results)
    const sources: WebSearchSource[] = []
    for (const raw of rows) {
      const row = asRecord(raw)
      const sourceUrl = textOf(row.url).trim()
      if (sourceUrl === '') continue
      const snippet = textOf(row.snippet).trim()
      const pageText = textOf(asRecord(row.fetch).text).trim()
      const summary = pageText !== '' ? pageText.slice(0, 1600) : snippet.slice(0, 1600)
      sources.push({
        url: sourceUrl,
        title: textOf(row.title).trim() || undefined,
        snippet: clean(snippet).slice(0, 240) || undefined,
        summary: summary || undefined,
        publishedAt: textOf(row.date).trim() || undefined,
      })
      if (sources.length >= maxResults) break
    }
    return { sources, truncated: false }
  },

  async fetch(backend, url, ctx: AdapterContext): Promise<WebFetchResult> {
    const payload = await requestJson(
      FETCH_URL,
      {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          accept: 'application/json',
          'x-api-key': keyOf(backend),
        },
        body: JSON.stringify({ urls: [url], format: 'markdown' }),
      },
      { timeoutMs: ctx.timeoutMs, signal: ctx.signal },
      'TinyFish',
    )
    const record = asRecord(payload)
    const first = asRecord(asArray(record.results)[0])
    const content = textOf(first.text)
    if (content.trim() !== '') {
      return {
        url: textOf(first.final_url).trim() || textOf(first.url).trim() || url,
        statusCode: 200,
        body: { kind: 'text', content },
        truncated: false,
      }
    }
    const failed = asRecord(asArray(record.errors)[0])
    const reason = textOf(failed.error).trim()
    throw new BackendError(
      `TinyFish could not fetch ${url}${reason === '' ? '' : `: ${reason}`}`,
      'target',
    )
  },
}
