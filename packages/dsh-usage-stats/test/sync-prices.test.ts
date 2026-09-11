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
        provider: '',
        model: 'deepseek-v4-flash',
        days: 'weekday',
        hours: '9-12,14-18',
        hit: 0.1,
        miss: 3,
        out: 9,
      },
      { provider: '', model: 'glm-4.5', days: 'daily', hours: '', hit: 5, miss: 2, out: 20 },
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
    expect(fenced).toEqual([
      { provider: '', model: 'ok-m', days: 'daily', hours: '', hit: 1, miss: 2, out: 3 },
    ])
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
    expect(mixed).toEqual([
      { provider: '', model: 'ok-m', days: 'daily', hours: '', hit: 1, miss: 2, out: 3 },
    ])
    expect(
      parsePriceJson(
        JSON.stringify([{ model: 'x', days: 'nope', hours: '', hit: 1, miss: 1, out: 1 }]),
      ),
    ).toBeNull()
    expect(parsePriceJson('not json')).toBeNull()
    expect(parsePriceJson('{"a":1}')).toBeNull()
  })
  // 2026-09：LLM 常把「全天」写成 null 或直接省略 hours 字段，旧实现按
  // 「hours 必须是字符串」整条丢弃 —— 这是价格表生成后静默丢模型的第二个来源。
  it('hours 为 null 或缺失时按全天处理', () => {
    const out = parsePriceJson(
      JSON.stringify([
        { model: 'a-model', days: 'daily', hours: null, hit: 1, miss: 2, out: 3 },
        { model: 'b-model', days: 'daily', hit: 1, miss: 2, out: 3 },
      ]),
    )
    expect(out).toEqual([
      { provider: '', model: 'a-model', days: 'daily', hours: '', hit: 1, miss: 2, out: 3 },
      { provider: '', model: 'b-model', days: 'daily', hours: '', hit: 1, miss: 2, out: 3 },
    ])
  })
  it('hours 带分钟/中文冒号时归一化为整点区间', () => {
    const out = parsePriceJson(
      JSON.stringify([
        {
          model: 'c-model',
          days: 'weekday',
          hours: '9:00-12:00,14:00-18:00',
          hit: 1,
          miss: 2,
          out: 3,
        },
        { model: 'd-model', days: 'weekday', hours: '9：00-12：00', hit: 1, miss: 2, out: 3 },
      ]),
    )
    expect(out?.map((r) => r.hours)).toEqual(['9-12,14-18', '9-12'])
  })
  it('仍然丢弃真正无法解析的 hours', () => {
    const out = parsePriceJson(
      JSON.stringify([
        { model: 'ok-model', days: 'daily', hours: '', hit: 1, miss: 2, out: 3 },
        { model: 'bad-hours', days: 'daily', hours: '上午9点到12点', hit: 1, miss: 2, out: 3 },
        { model: 'num-hours', days: 'daily', hours: 9, hit: 1, miss: 2, out: 3 },
      ]),
    )
    expect(out).toEqual([
      { provider: '', model: 'ok-model', days: 'daily', hours: '', hit: 1, miss: 2, out: 3 },
    ])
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
  // 2026-09：清单里给的是实际模型 id（如 deepseek-flash），模型却按官方展示名
  // （DeepSeek-V4-Flash）输出 → 价格表与账本对不上，等于没生成。
  it('system prompt 要求 model 字段按清单原样输出', async () => {
    let seenSystem = ''
    const d = deps({
      complete: async (system) => {
        seenSystem = system
        return '[]'
      },
    })
    await syncPrices(d, { models: ['deepseek-flash'] })
    expect(seenSystem).toContain('完全一致')
  })
  // 生成结果与清单的差集：弹窗要告诉用户哪些模型没检索到（已跳过）。
  it('reports skipped models: 清单里有但生成结果里没有价格的模型', async () => {
    const outcome = await syncPrices(deps(), {
      models: ['deepseek-v4-flash', 'qwen-max', 'gpt-5.6-terra'],
    })
    expect(outcome.ok).toBe(true)
    if (!outcome.ok) return
    expect(outcome.value.requested).toEqual(['deepseek-v4-flash', 'qwen-max', 'gpt-5.6-terra'])
    expect(outcome.value.skipped).toEqual(['qwen-max', 'gpt-5.6-terra'])
  })
  it('reports skipped models: 清单全部覆盖时为空（清单外模型不算跳过）', async () => {
    // deps 的 complete 额外输出 glm-4.5（不在清单里）——不得算作 skipped 的反面素材
    const outcome = await syncPrices(deps(), { models: ['deepseek-v4-flash'] })
    expect(outcome.ok).toBe(true)
    if (!outcome.ok) return
    expect(outcome.value.requested).toEqual(['deepseek-v4-flash'])
    expect(outcome.value.skipped).toEqual([])
  })
  it('reports skipped models: 空清单（默认主流组合检索）时两者皆空', async () => {
    const outcome = await syncPrices(deps(), {})
    expect(outcome.ok).toBe(true)
    if (!outcome.ok) return
    expect(outcome.value.requested).toEqual([])
    expect(outcome.value.skipped).toEqual([])
  })
  it('reports skipped models: 清单去重并去掉空白项', async () => {
    const outcome = await syncPrices(deps(), {
      models: [' deepseek-v4-flash ', 'deepseek-v4-flash', '   '],
    })
    expect(outcome.ok).toBe(true)
    if (!outcome.ok) return
    expect(outcome.value.requested).toEqual(['deepseek-v4-flash'])
    expect(outcome.value.skipped).toEqual([])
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
