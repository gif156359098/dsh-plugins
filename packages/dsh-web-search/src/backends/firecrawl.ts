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

const BASE = 'https://api.firecrawl.dev/v2'
const MAX_SUMMARY_CHARS = 1600

function keyOf(backend: BackendConfig): string {
  return backend.apiKey.trim()
}

function clean(value: string): string {
  return value.replace(/\s+/g, ' ').trim()
}

export const firecrawlAdapter: SearchAdapter = {
  kind: 'firecrawl',

  supports(backend, capability) {
    if (keyOf(backend) === '') return false
    return capability === 'search' ? backend.search : backend.fetch
  },

  async search(backend, query, maxResults, ctx: AdapterContext): Promise<WebSearchResult> {
    const limit = Math.max(1, maxResults)
    const payload = await requestJson(
      `${BASE}/search`,
      {
        method: 'POST',
        headers: { 'content-type': 'application/json', authorization: `Bearer ${keyOf(backend)}` },
        body: JSON.stringify({ query, limit }),
      },
      { timeoutMs: ctx.timeoutMs, signal: ctx.signal },
      'Firecrawl',
    )
    const record = asRecord(payload)
    const data = asRecord(record.data)
    const rows = Array.isArray(record.data) ? record.data : asArray(data.web)
    const sources: WebSearchSource[] = []
    for (const raw of rows) {
      const row = asRecord(raw)
      const url = textOf(row.url).trim()
      if (url === '') continue
      const description = textOf(row.description).trim()
      const markdown = textOf(row.markdown).trim()
      sources.push({
        url,
        title: textOf(row.title).trim() || undefined,
        snippet: clean(description).slice(0, 240) || undefined,
        summary:
          (markdown !== '' ? markdown : description).slice(0, MAX_SUMMARY_CHARS) || undefined,
        publishedAt: textOf(row.publishedDate ?? row.published_date).trim() || undefined,
      })
      if (sources.length >= limit) break
    }
    return { sources, truncated: false }
  },

  async fetch(backend, url, ctx: AdapterContext): Promise<WebFetchResult> {
    const payload = await requestJson(
      `${BASE}/scrape`,
      {
        method: 'POST',
        headers: { 'content-type': 'application/json', authorization: `Bearer ${keyOf(backend)}` },
        body: JSON.stringify({ url, formats: ['markdown'], onlyMainContent: true }),
      },
      { timeoutMs: ctx.timeoutMs, signal: ctx.signal },
      'Firecrawl',
    )
    const record = asRecord(payload)
    const data = asRecord(record.data)
    const metadata = asRecord(data.metadata)
    const markdown = textOf(data.markdown)
    const statusCode = numberOrUndefined(metadata.statusCode) ?? 200
    const finalUrl = textOf(metadata.sourceURL).trim() || textOf(metadata.url).trim() || url
    if (markdown.trim() === '') {
      if (statusCode >= 400) {
        return { url: finalUrl, statusCode, body: { kind: 'text', content: '' }, truncated: false }
      }
      const reason = textOf(record.error).trim()
      throw new BackendError(
        `Firecrawl could not scrape ${url}${reason === '' ? '' : `: ${reason}`}`,
        'target',
      )
    }
    return {
      url: finalUrl,
      statusCode,
      body: { kind: 'text', content: markdown },
      truncated: false,
    }
  },

  async usage(backend, ctx: AdapterContext): Promise<RemoteUsage | null> {
    if (keyOf(backend) === '') return null
    const res = await request(
      `${BASE}/team/credit-usage`,
      {
        method: 'GET',
        headers: { authorization: `Bearer ${keyOf(backend)}`, accept: 'application/json' },
      },
      { timeoutMs: Math.min(ctx.timeoutMs, 8000), signal: ctx.signal },
    )
    ensureOk(res, 'Firecrawl')
    const payload = asRecord(parseJson(res, 'Firecrawl'))
    const data = asRecord(payload.data ?? payload)
    const remaining = numberOrUndefined(data.remainingCredits ?? data.remaining_credits)
    const limit = numberOrUndefined(data.planCredits ?? data.plan_credits)
    if (remaining === undefined) return null
    const resetText = textOf(data.billingPeriodEnd ?? data.billing_period_end)
    const resetAt = resetText === '' ? undefined : Date.parse(resetText)
    return {
      remaining,
      limit,
      used: limit !== undefined ? Math.max(0, limit - remaining) : undefined,
      resetAt: resetAt !== undefined && Number.isFinite(resetAt) ? resetAt : undefined,
    }
  },
}
