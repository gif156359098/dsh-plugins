import { afterEach, describe, expect, it, vi } from 'vitest'
import { WebError } from '@deepseek-ai/dsh-web'
import { WebSearchRouter } from '../src/router.js'
import { StateStore } from '../src/state.js'
import type { BackendConfig, ResolvedConfig } from '../src/types.js'

function backend(overrides: Partial<BackendConfig> = {}): BackendConfig {
  return {
    id: 'brave-1',
    kind: 'brave',
    label: 'Brave 1',
    enabled: true,
    apiKey: 'k1',
    priority: 10,
    search: true,
    fetch: false,
    quotaPeriod: 'none',
    quotaLimit: 0,
    searchCost: 1,
    fetchCost: 0,
    ...overrides,
  }
}

function config(
  backends: BackendConfig[],
  overrides: Partial<ResolvedConfig> = {},
): ResolvedConfig {
  return {
    enabled: true,
    backendTimeoutMs: 5000,
    totalTimeoutMs: 10000,
    cooldownMs: 60000,
    backends,
    ...overrides,
  }
}

function okResponse(body: unknown): Response {
  return new Response(JSON.stringify(body), {
    status: 200,
    headers: { 'content-type': 'application/json' },
  })
}

function braveBody(url: string): unknown {
  return { web: { results: [{ url, title: 'Title', description: 'Snippet' }] } }
}

function tokenOf(init: RequestInit | undefined): string {
  const headers = init?.headers as Record<string, string> | undefined
  return headers?.['x-subscription-token'] ?? ''
}

afterEach(() => {
  vi.unstubAllGlobals()
})

describe('WebSearchRouter', () => {
  it('429 时按 Retry-After 冷却并切换到下一个后端', async () => {
    const tokens: string[] = []
    vi.stubGlobal(
      'fetch',
      vi.fn(async (_url: string, init?: RequestInit) => {
        tokens.push(tokenOf(init))
        if (tokens.length === 1) {
          return new Response('rate limited', { status: 429, headers: { 'retry-after': '120' } })
        }
        return okResponse(braveBody('https://ok.example'))
      }),
    )
    const now = 1_000_000
    const router = new WebSearchRouter({
      getConfig: () =>
        config([
          backend({ id: 'b1', label: 'Brave 1', apiKey: 'k1', priority: 10 }),
          backend({ id: 'b2', label: 'Brave 2', apiKey: 'k2', priority: 20 }),
        ]),
      stateStore: new StateStore(),
      now: () => now,
    })
    const result = await router.search({ query: 'hello' })
    expect(tokens).toEqual(['k1', 'k2'])
    expect(result.sources.map((s) => s.url)).toEqual(['https://ok.example'])
    const status = router.status()
    expect(status.backends[0].cooldownUntil).toBe(now + 120_000)
    expect(status.backends[0].lastErrorCode).toBe('rate_limit')
    expect(status.backends[1].lastSuccessAt).toBe(now)
    expect(status.backends[1].cooldownUntil).toBeUndefined()
  })

  it('本地额度用尽后自动跳过该后端', async () => {
    const tokens: string[] = []
    vi.stubGlobal(
      'fetch',
      vi.fn(async (_url: string, init?: RequestInit) => {
        tokens.push(tokenOf(init))
        return okResponse(braveBody(`https://ok.example/${tokens.length}`))
      }),
    )
    const router = new WebSearchRouter({
      getConfig: () =>
        config([
          backend({
            id: 'b1',
            apiKey: 'k1',
            priority: 10,
            quotaPeriod: 'month',
            quotaLimit: 1,
            searchCost: 1,
          }),
          backend({ id: 'b2', apiKey: 'k2', priority: 20 }),
        ]),
      stateStore: new StateStore(),
      now: () => Date.UTC(2026, 11, 28, 12, 0, 0),
    })
    await router.search({ query: 'one' })
    await router.search({ query: 'two' })
    expect(tokens).toEqual(['k1', 'k2'])
    const status = router.status()
    expect(status.backends[0].quota.used).toBe(1)
    expect(status.backends[0].quota.remaining).toBe(0)
  })

  it('全部后端跳过或失败时抛 WEB_PROVIDER_ERROR 并带上原因', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => okResponse(braveBody('https://ok.example'))),
    )
    const router = new WebSearchRouter({
      getConfig: () =>
        config([backend({ id: 'b1', quotaPeriod: 'month', quotaLimit: 1, searchCost: 1 })]),
      stateStore: new StateStore(),
      now: () => Date.UTC(2026, 11, 28, 12, 0, 0),
    })
    await router.search({ query: 'one' })
    const error = await router.search({ query: 'two' }).catch((err: unknown) => err)
    expect(error).toBeInstanceOf(WebError)
    expect((error as WebError).code).toBe('WEB_PROVIDER_ERROR')
    expect((error as WebError).message).toContain('本地额度已用尽')
  })

  it('停用插件时 available 为 false 且请求抛 WEB_PROVIDER_UNAVAILABLE', async () => {
    const fetchMock = vi.fn()
    vi.stubGlobal('fetch', fetchMock)
    const router = new WebSearchRouter({
      getConfig: () => config([backend()], { enabled: false }),
      stateStore: new StateStore(),
    })
    expect(router.available('search')).toBe(false)
    const error = await router.search({ query: 'x' }).catch((err: unknown) => err)
    expect((error as WebError).code).toBe('WEB_PROVIDER_UNAVAILABLE')
    expect(fetchMock).not.toHaveBeenCalled()
  })

  it('没有可服务搜索的后端时 available 为 false', () => {
    const router = new WebSearchRouter({
      getConfig: () => config([backend({ search: false, fetch: true })]),
      stateStore: new StateStore(),
    })
    expect(router.available('search')).toBe(false)
  })

  it('空查询与非 http(s) URL 在调用后端前被拒绝', async () => {
    const router = new WebSearchRouter({
      getConfig: () => config([backend()]),
      stateStore: new StateStore(),
    })
    const empty = await router.search({ query: '   ' }).catch((err: unknown) => err)
    expect((empty as WebError).code).toBe('WEB_INVALID_REQUEST')
    const scheme = await router.fetch({ url: 'file:///etc/passwd' }).catch((err: unknown) => err)
    expect((scheme as WebError).code).toBe('WEB_FETCH_INVALID_URL')
  })
})
