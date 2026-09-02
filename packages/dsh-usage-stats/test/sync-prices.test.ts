import { describe, expect, it } from 'vitest'
import {
  MAX_MODELS,
  parsePriceJson,
  queryForModels,
  syncPrices,
  type SyncPriceDeps,
} from '../src/sync-prices'

const T = String.fromCharCode(96)

const sources = [
  {
    url: 'https://example.com/a',
    title: 'DeepSeek 官方定价',
    snippet: 'deepseek-v4-flash 输入 1.5 元/百万 tokens',
  },
  { url: 'https://example.com/b', title: 'GLM 定价', snippet: 'glm-4.5 2 元/百万 tokens' },
]

const deps = (over: Partial<SyncPriceDeps> = {}): SyncPriceDeps => ({
  search: async () => ({ sources }),
  complete: async () =>
    JSON.stringify([
      {
        model: 'deepseek-v4-flash',
        days: 'weekday',
        hours: '9-12,14-18',
        hit: 0.1,
        miss: 3.0,
        out: 9.0,
      },
      {
        model: 'deepseek-v4-flash',
        days: 'daily',
        hours: '',
        hit: 0.05,
        miss: 1.5,
        out: 4.5,
      },
      { model: 'glm-4.5', days: 'daily', hours: '', hit: 5, miss: 2, out: 20 },
      { model: '    ', days: 'daily', hours: '', hit: 1, miss: 1, out: 1 }, // 脏条目
    ]),
  ...over,
})

describe('queryForModels', () => {
  it('includes model names when provided, capped at MAX_MODELS', () => {
    const q = queryForModels(['deepseek-v4-flash', 'glm-4.5'])
    expect(q).toContain('deepseek-v4-flash')
    expect(q).toContain('glm-4.5')
    const many = Array.from({ length: 50 }, (_, i) => 'm' + i)
    expect(queryForModels(many).split(' ').length).toBeLessThan(MAX_MODELS + 10)
  })
  it('uses the default model mix when empty', () => {
    expect(queryForModels([])).toContain('DeepSeek')
    expect(queryForModels([])).toContain('GLM')
  })
})

describe('parsePriceJson', () => {
  it('parses and canonicalizes a valid rule array', () => {
    const out = parsePriceJson(
      JSON.stringify([
        {
          model: 'deepseek-v4-flash',
          days: 'mon-fri',
          hours: '14-18,9-12',
          hit: 0.1,
          miss: 3.0,
          out: 9.0,
        },
        { model: 'glm-4.5', days: 'daily', hours: '', hit: 5, miss: 2, out: 20 },
      ]),
    )
    expect(out).toEqual([
      {
        model: 'deepseek-v4-flash',
        days: 'weekday',
        hours: '9-12,14-18',
        hit: 0.1,
        miss: 3,
        out: 9,
      },
      { model: 'glm-4.5', days: 'daily', hours: '', hit: 5, miss: 2, out: 20 },
    ])
  })
  it('tolerates fences', () => {
    const f = T.repeat(3)
    const payload =
      f +
      'json\n' +
      JSON.stringify([{ model: 'ok-m', days: 'daily', hours: '', hit: 1, miss: 2, out: 3 }]) +
      '\n' +
      f
    const fenced = parsePriceJson(payload)
    expect(fenced).toEqual([{ model: 'ok-m', days: 'daily', hours: '', hit: 1, miss: 2, out: 3 }])
  })
  it('filters dirty entries and rejects all-invalid batches', () => {
    const mixed = parsePriceJson(
      JSON.stringify([
        { model: 'ok-m', days: 'daily', hours: '', hit: 1, miss: 2, out: 3 },
        { model: '', days: 'daily', hours: '', hit: 1, miss: 2, out: 3 },
        { model: 'bad-days', days: 'nope', hours: '', hit: 1, miss: 2, out: 3 },
        { model: 'bad-hours', days: 'daily', hours: '9-12,14', hit: 1, miss: 2, out: 3 },
        { model: 'neg', days: 'daily', hours: '', hit: -1, miss: 2, out: 3 },
      ]),
    )
    expect(mixed).toEqual([{ model: 'ok-m', days: 'daily', hours: '', hit: 1, miss: 2, out: 3 }])
    expect(
      parsePriceJson(
        JSON.stringify([{ model: 'x', days: 'nope', hours: '', hit: 1, miss: 1, out: 1 }]),
      ),
    ).toBeNull()
    expect(parsePriceJson('not json')).toBeNull()
    expect(parsePriceJson('{"a":1}')).toBeNull()
  })
})

describe('syncPrices', () => {
  it('normal path: search → generate → canonical prices + sources', async () => {
    const outcome = await syncPrices(deps(), { models: ['deepseek-v4-flash'] })
    expect(outcome.ok).toBe(true)
    if (!outcome.ok) return
    expect(outcome.value.prices).toHaveLength(3)
    expect(outcome.value.sources).toEqual(sources.map((s) => ({ url: s.url, title: s.title })))
  })
  it('passes models to the query builder', async () => {
    const seen: string[] = []
    const d = deps({
      search: async (q) => {
        seen.push(q)
        return { sources }
      },
    })
    await syncPrices(d, { models: ['glm-4.5', 'gpt-4.1'] })
    expect(seen[0]).toContain('glm-4.5')
    expect(seen[0]).toContain('gpt-4.1')
  })
  it('rejects non-string models as bad-request', async () => {
    const outcome = await syncPrices(deps(), { models: [42 as unknown as string] })
    expect(outcome.ok).toBe(false)
    if (outcome.ok) return
    expect(outcome.error.code).toBe('bad-request')
  })
  it('search throws → search-failed', async () => {
    const outcome = await syncPrices(
      deps({
        search: async () => {
          throw new Error('boom')
        },
      }),
      {},
    )
    expect(outcome.ok).toBe(false)
    if (outcome.ok) return
    expect(outcome.error.code).toBe('search-failed')
  })
  it('empty sources → search-failed', async () => {
    const outcome = await syncPrices(deps({ search: async () => ({ sources: [] }) }), {})
    expect(outcome.ok).toBe(false)
    if (outcome.ok) return
    expect(outcome.error.code).toBe('search-failed')
  })
  it('complete throws → generation-failed', async () => {
    const outcome = await syncPrices(
      deps({
        complete: async () => {
          throw new Error('nope')
        },
      }),
      {},
    )
    expect(outcome.ok).toBe(false)
    if (outcome.ok) return
    expect(outcome.error.code).toBe('generation-failed')
  })
  it('unparseable output → parse-failed', async () => {
    const outcome = await syncPrices(deps({ complete: async () => 'garbage' }), {})
    expect(outcome.ok).toBe(false)
    if (outcome.ok) return
    expect(outcome.error.code).toBe('parse-failed')
  })
  it('system prompt mentions formatting rules', async () => {
    let seenSystem = ''
    const d = deps({
      complete: async (system) => {
        seenSystem = system
        return '[]'
      },
    })
    await syncPrices(d, {})
    expect(seenSystem).toContain('JSON')
    expect(seenSystem).toContain('days')
  })
  it('caps rules at MAX_PRICE_RULES', async () => {
    const rules = Array.from({ length: 200 }, (_, i) => ({
      model: 'm' + (100 + i),
      days: 'daily',
      hours: '',
      hit: 1,
      miss: 2,
      out: 3,
    }))
    const outcome = await syncPrices(deps({ complete: async () => JSON.stringify(rules) }), {})
    expect(outcome.ok).toBe(true)
    if (!outcome.ok) return
    expect(outcome.value.prices.length).toBeLessThanOrEqual(60)
  })
})
