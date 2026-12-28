import type { WebSearchResult, WebSearchSource } from '@deepseek-ai/dsh-web'
import type { BackendConfig } from '../types.js'
import { asArray, asRecord, requestJson, textOf } from './http.js'
import type { AdapterContext, SearchAdapter } from './types.js'

const BASE = 'https://api.search.brave.com/res/v1/web/search'

function keyOf(backend: BackendConfig): string {
  return backend.apiKey.trim()
}

function clean(value: string): string {
  return value.replace(/\s+/g, ' ').trim()
}

export const braveAdapter: SearchAdapter = {
  kind: 'brave',

  supports(backend, capability) {
    return capability === 'search' && backend.search && keyOf(backend) !== ''
  },

  async search(backend, query, maxResults, ctx: AdapterContext): Promise<WebSearchResult> {
    const limit = Math.max(1, maxResults)
    const url = `${BASE}?q=${encodeURIComponent(query)}&count=${String(limit)}`
    const payload = await requestJson(
      url,
      {
        method: 'GET',
        headers: { accept: 'application/json', 'x-subscription-token': keyOf(backend) },
      },
      { timeoutMs: ctx.timeoutMs, signal: ctx.signal },
      'Brave',
    )
    const rows = asArray(asRecord(asRecord(payload).web).results)
    const sources: WebSearchSource[] = []
    for (const raw of rows) {
      const row = asRecord(raw)
      const sourceUrl = textOf(row.url).trim()
      if (sourceUrl === '') continue
      const description = textOf(row.description).trim()
      sources.push({
        url: sourceUrl,
        title: textOf(row.title).trim() || undefined,
        snippet: clean(description).slice(0, 240) || undefined,
        summary: description.slice(0, 1600) || undefined,
        publishedAt: textOf(row.page_age).trim() || undefined,
      })
      if (sources.length >= limit) break
    }
    return { sources, truncated: false }
  },
}
