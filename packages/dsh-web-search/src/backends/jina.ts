import type { WebFetchResult, WebSearchResult, WebSearchSource } from '@deepseek-ai/dsh-web'
import type { BackendConfig } from '../types.js'
import { BackendError } from './errors.js'
import { asArray, asRecord, ensureOk, request, statusError, textOf } from './http.js'
import type { AdapterContext, SearchAdapter } from './types.js'

const READER_BASE = 'https://r.jina.ai/'
const SEARCH_BASE = 'https://s.jina.ai/'
const MAX_SUMMARY_CHARS = 1600

function keyOf(backend: BackendConfig): string {
  return backend.apiKey.trim()
}

function authHeaders(backend: BackendConfig): Record<string, string> {
  const key = keyOf(backend)
  return key === '' ? {} : { authorization: `Bearer ${key}` }
}

function clean(value: string): string {
  return value.replace(/\s+/g, ' ').trim()
}

function sourceFromItem(raw: unknown): WebSearchSource | undefined {
  const item = asRecord(raw)
  const url = textOf(item.url).trim()
  if (!/^https?:\/\//i.test(url)) return undefined
  const description = textOf(item.description).trim()
  const body = (textOf(item.content) || textOf(item.text)).trim()
  const summary = body !== '' ? body : description
  return {
    url,
    title: textOf(item.title).trim() || undefined,
    snippet: clean(description || body).slice(0, 240) || undefined,
    summary: summary.slice(0, MAX_SUMMARY_CHARS) || undefined,
    publishedAt: textOf(item.publishedTime ?? item.published_time).trim() || undefined,
  }
}

/** Fallback parser for Jina Search when it answers with markdown instead of JSON. */
export function parseJinaSearchText(text: string, maxResults: number): WebSearchSource[] {
  const sources: WebSearchSource[] = []
  const seen = new Set<string>()
  const lines = text.split(/\r?\n/)
  let currentTitle = ''
  for (const line of lines) {
    const heading = /^#{1,6}\s+(.+?)\s*$/.exec(line)
    if (heading !== null) {
      currentTitle = heading[1].replace(/\[([^\]]+)\]\([^)]*\)/g, '$1').trim()
      continue
    }
    const urlLine = /^(?:URL|URL Source|Source):\s*(https?:\/\/\S+)/i.exec(line.trim())
    const url = urlLine?.[1] ?? /(https?:\/\/[^\s)\]"']+)/.exec(line)?.[1]
    if (url === undefined || seen.has(url)) continue
    seen.add(url)
    sources.push({ url, title: currentTitle === '' ? undefined : currentTitle })
    if (sources.length >= maxResults) break
  }
  return sources
}

export const jinaAdapter: SearchAdapter = {
  kind: 'jina',

  supports(backend, capability) {
    if (capability === 'search') return backend.search && keyOf(backend) !== ''
    return backend.fetch
  },

  async search(backend, query, maxResults, ctx: AdapterContext): Promise<WebSearchResult> {
    if (keyOf(backend) === '') {
      throw new BackendError('Jina Search requires an API key', 'auth')
    }
    const res = await request(
      `${SEARCH_BASE}?q=${encodeURIComponent(query)}`,
      {
        method: 'GET',
        headers: {
          accept: 'application/json',
          'x-return-format': 'markdown',
          ...authHeaders(backend),
        },
      },
      { timeoutMs: ctx.timeoutMs, signal: ctx.signal },
    )
    ensureOk(res, 'Jina')
    const limit = Math.max(1, maxResults)
    if (res.contentType.includes('json')) {
      let payload: unknown
      try {
        payload = JSON.parse(res.text)
      } catch (error) {
        throw new BackendError('Jina returned invalid JSON', 'invalid_response', { cause: error })
      }
      const data = Array.isArray(payload) ? payload : asArray(asRecord(payload).data)
      const sources: WebSearchSource[] = []
      for (const raw of data) {
        const source = sourceFromItem(raw)
        if (source === undefined) continue
        sources.push(source)
        if (sources.length >= limit) break
      }
      return { sources, truncated: false }
    }
    return { sources: parseJinaSearchText(res.text, limit), truncated: false }
  },

  async fetch(backend, url, ctx: AdapterContext): Promise<WebFetchResult> {
    const res = await request(
      `${READER_BASE}${url}`,
      {
        method: 'GET',
        headers: {
          accept: 'text/plain',
          'x-return-format': 'markdown',
          ...authHeaders(backend),
        },
      },
      { timeoutMs: ctx.timeoutMs, signal: ctx.signal },
    )
    if (!res.ok) {
      const err = statusError(res, 'Jina')
      if (err.code === 'bad_request') {
        throw new BackendError(`Jina could not fetch ${url}: ${err.message}`, 'target')
      }
      throw err
    }
    const content = res.text.trim()
    if (content === '') throw new BackendError(`Jina returned no content for ${url}`, 'target')
    return {
      url: res.url || url,
      statusCode: 200,
      body: { kind: 'text', content },
      truncated: false,
    }
  },
}
