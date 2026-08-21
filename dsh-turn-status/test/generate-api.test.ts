import { afterEach, describe, expect, it, vi } from 'vitest'
import { generatePhrasesApi } from '../src/client/generate-api.js'

afterEach(() => {
  vi.unstubAllGlobals()
})

const okBody = {
  ok: true,
  value: { phrases: ['摸鱼', '划水'], sources: [{ url: 'https://example.com/a', title: 't' }] },
}

function stubFetch(response: unknown, init?: { ok?: boolean; status?: number }) {
  const res = {
    ok: init?.ok ?? true,
    status: init?.status ?? 200,
    json: async () => response,
  } as Response
  vi.stubGlobal(
    'fetch',
    vi.fn(async () => res),
  )
}

describe('generatePhrasesApi', () => {
  it('成功信封 → ok + value，POST 到 /turn-status/generate', async () => {
    stubFetch(okBody)
    const calls: unknown[] = []
    vi.mocked(fetch).mockImplementation(async (url, init) => {
      calls.push([url, init])
      return { ok: true, status: 200, json: async () => okBody } as unknown as Response
    })
    const outcome = await generatePhrasesApi({ locale: 'zh', count: 12 })
    expect(outcome).toEqual({ ok: true, value: okBody.value })
    expect(calls[0]).toEqual([
      '/turn-status/generate',
      {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ locale: 'zh', count: 12 }),
      },
    ])
  })
  it('错误信封 → 透传 code/message', async () => {
    stubFetch({ ok: false, error: { code: 'search-failed', message: 'boom' } })
    const outcome = await generatePhrasesApi({ locale: 'zh' })
    expect(outcome).toEqual({ ok: false, error: { code: 'search-failed', message: 'boom' } })
  })
  it('HTTP 非 2xx → transport', async () => {
    stubFetch({}, { ok: false, status: 500 })
    const outcome = await generatePhrasesApi({ locale: 'zh' })
    expect(outcome.ok).toBe(false)
    if (outcome.ok) return
    expect(outcome.error.code).toBe('transport')
  })
  it('响应非 JSON / 非信封 / value 缺 phrases → transport', async () => {
    stubFetch('not json')
    expect((await generatePhrasesApi({ locale: 'zh' })).ok).toBe(false)
    stubFetch({ hello: 1 })
    expect((await generatePhrasesApi({ locale: 'zh' })).ok).toBe(false)
    stubFetch({ ok: true, value: { sources: [] } })
    expect((await generatePhrasesApi({ locale: 'zh' })).ok).toBe(false)
  })
  it('网络异常 → transport', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => {
        throw new Error('net')
      }),
    )
    const outcome = await generatePhrasesApi({ locale: 'zh' })
    expect(outcome.ok).toBe(false)
    if (outcome.ok) return
    expect(outcome.error.code).toBe('transport')
  })
})
