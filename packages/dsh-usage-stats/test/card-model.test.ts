import { describe, expect, it } from 'vitest'
import {
  createCardModel,
  deriveWindowsText,
  parsePriceLines,
  serializePriceLines,
  type ConfigBackend,
  type UsageStatsConfigLike,
} from '../src/client/card-model'

function backend(initial: UsageStatsConfigLike = {}): ConfigBackend & { saved: unknown[] } {
  let value: UsageStatsConfigLike | null = initial
  const saved: unknown[] = []
  return {
    saved,
    get: async () => value,
    set: async (cfg) => {
      saved.push(cfg)
      value = cfg
      return true
    },
  }
}

const settle = () => new Promise((resolve) => setTimeout(resolve, 0))

describe('parsePriceLines', () => {
  it('parses v2 rules (3/4/5 token forms)', () => {
    const lines = [
      'deepseek-v4-flash weekday 9-12,14-18 0.10 3.0 9.0',
      'deepseek-v4-flash daily 0.05 1.5 4.5',
      'glm-4.5 5.0 2.0 20.0',
      'gpt-4.1 mon-fri,sat 8-10 1 2 3',
    ].join('\n')
    const r = parsePriceLines(lines)
    expect(r).toHaveLength(4)
    expect(r![0]).toEqual({
      provider: '',
      model: 'deepseek-v4-flash',
      days: 'weekday',
      hours: '9-12,14-18',
      hit: 0.1,
      miss: 3,
      out: 9,
    })
    expect(r![1]).toEqual({
      provider: '',
      model: 'deepseek-v4-flash',
      days: 'daily',
      hours: '',
      hit: 0.05,
      miss: 1.5,
      out: 4.5,
    })
    // 3-token：缺省 daily + 全天
    expect(r![2]).toEqual({
      provider: '',
      model: 'glm-4.5',
      days: 'daily',
      hours: '',
      hit: 5,
      miss: 2,
      out: 20,
    })
    // 组合天 + 时段，canonical 归一（mon-fri,sat = mon-sat 连续；8-10 排序）
    expect(r![3]).toEqual({
      provider: '',
      model: 'gpt-4.1',
      days: 'mon-sat',
      hours: '8-10',
      hit: 1,
      miss: 2,
      out: 3,
    })
  })
  it('normalizes day aliases to canonical text', () => {
    const r = parsePriceLines('m1 mon-fri 9-12 1 2 3')
    expect(r![0].days).toBe('weekday')
    expect(parsePriceLines('m2 weekend 1 2 3')![0].days).toBe('weekend')
    // 连续天自动合并为区间
    expect(parsePriceLines('m3 mon,tue,fri 1 2 3')![0].days).toBe('mon-tue,fri')
  })
  it('rejects malformed lines', () => {
    expect(parsePriceLines('m1 daily 1 2')).toBeNull() // 数字不足
    expect(parsePriceLines('m1 daily 9-12 1 2 3 4')).toBeNull() // 多余 token
    expect(parsePriceLines('m1 nope 1 2 3')).toBeNull() // 非法星期
    expect(parsePriceLines('m1 daily 9-12,14 1 2 3')).toBeNull() // 非法时段
    expect(parsePriceLines('m1 daily 1 2 -1')).toBeNull() // 负数
    expect(parsePriceLines('a daily 1 2 3\nb daily 1 2 3')).toBeNull() // 模型名太短
  })
  it('accepts empty text as empty list', () => {
    expect(parsePriceLines('')).toEqual([])
  })
  it('allows the same model on multiple lines', () => {
    const r = parsePriceLines('m1 weekday 9-12 1 2 3\nm1 daily 4 5 6')
    expect(r).toHaveLength(2)
  })
})

describe('serializePriceLines', () => {
  it('round-trips v2 rules', () => {
    const r = parsePriceLines('m1 weekday 9-12,14-18 1 2 3\nm1 daily 4 5 6')
    expect(serializePriceLines(r!)).toBe('m1 weekday 9-12,14-18 1 2 3\nm1 daily 4 5 6')
  })
  it('serializes 3-token default without hours', () => {
    const r = parsePriceLines('m1 daily 4 5 6')
    expect(serializePriceLines(r!)).toBe('m1 daily 4 5 6')
  })
})

describe('deriveWindowsText', () => {
  it('collects and merges windows from rules with hours across models', () => {
    expect(
      deriveWindowsText([
        {
          provider: '',
          model: 'm1',
          days: 'weekday',
          hours: '9-12,14-18',
          hit: 1,
          miss: 2,
          out: 3,
        },
        { provider: '', model: 'm2', days: 'daily', hours: '', hit: 1, miss: 2, out: 3 },
        { provider: '', model: 'm3', days: 'weekend', hours: '10-13', hit: 1, miss: 2, out: 3 },
      ]),
    ).toBe('9-13,14-18') // 10-13 与 9-12 衔接合并为 9-13
  })
  it('returns empty when no rule carries hours (third-party flat pricing)', () => {
    expect(
      deriveWindowsText([
        { provider: '', model: 'm1', days: 'daily', hours: '', hit: 1, miss: 2, out: 3 },
      ]),
    ).toBe('')
    expect(deriveWindowsText([])).toBe('')
  })
})

describe('createCardModel', () => {
  it('seeds from the backend value and derives the highlight window from prices', async () => {
    const b = backend({
      enabled: false,
      sidebarMetric: 'off',
      prices: [
        {
          provider: '',
          model: 'm1',
          days: 'weekday',
          hours: '9-12,14-18',
          hit: 1,
          miss: 2,
          out: 3,
        },
        { provider: '', model: 'm1', days: 'daily', hours: '', hit: 4, miss: 5, out: 6 },
      ],
      retentionDays: 7,
      refreshSeconds: 8,
    })
    const m = createCardModel(b)
    await settle()
    expect(m.getSnapshot().ready).toBe(true)
    expect(m.getSnapshot().enabled).toBe(false)
    expect(m.getSnapshot().pricesText).toBe('m1 weekday 9-12,14-18 1 2 3\nm1 daily 4 5 6')
    expect(m.getSnapshot().retentionText).toBe('7')
    expect(m.getSnapshot().dirty).toBe(false)
    expect(m.getSnapshot().refreshSeconds).toBe(8)
    expect(m.getSnapshot().priceWindowsText).toBe('9-12,14-18')
    expect(m.getSnapshot().sidebarCost).toBe(false)
  })
  it('invalid fields block save and mark dirty', async () => {
    const m = createCardModel(backend({}))
    await settle()
    m.setPricesText('m1 daily 1 2')
    m.setRefreshText('99999')
    expect(m.getSnapshot().pricesInvalid).toBe(true)
    expect(m.getSnapshot().refreshInvalid).toBe(true)
    expect(m.getSnapshot().dirty).toBe(true)
    await m.save()
    expect(m.getSnapshot().failed).toBe(true)
  })
  it('save sends ONE full config with v2 rules (no peakWindows field)', async () => {
    const b = backend({})
    const m = createCardModel(b)
    await settle()
    m.setPricesText('m1 weekday 9-12,14-18 1 2 3\nm1 daily 4 5 6')
    m.setRetentionText('30')
    m.setRefreshText('10')
    await m.save()
    expect(m.getSnapshot().failed).toBe(false)
    expect(b.saved).toHaveLength(1)
    expect(b.saved[0]).toEqual({
      enabled: true,
      sidebarMetric: 'tokens',
      prices: [
        {
          provider: '',
          model: 'm1',
          days: 'weekday',
          hours: '9-12,14-18',
          hit: 1,
          miss: 2,
          out: 3,
        },
        { provider: '', model: 'm1', days: 'daily', hours: '', hit: 4, miss: 5, out: 6 },
      ],
      retentionDays: 30,
      refreshSeconds: 10,
    })
    expect(m.getSnapshot().dirty).toBe(false)
    expect(m.getSnapshot().priceWindowsText).toBe('9-12,14-18') // 推导自刚保存的价格表
  })
  it('save includes sidebarMetric when toggled（关掉落 off）', async () => {
    const b = backend({})
    const m = createCardModel(b)
    await settle()
    expect(m.getSnapshot().sidebarCost).toBe(true)
    m.setSidebarCost(false)
    expect(m.getSnapshot().dirty).toBe(true)
    await m.save()
    expect(m.getSnapshot().failed).toBe(false)
    expect(b.saved).toHaveLength(1)
    expect((b.saved[0] as { sidebarMetric: string }).sidebarMetric).toBe('off')
    expect(m.getSnapshot().sidebarCost).toBe(false)
  })
  it('reports a failed persist and keeps the staged edits', async () => {
    const b: ConfigBackend = { get: async () => ({}), set: async () => false }
    const m = createCardModel(b)
    await settle()
    m.setEnabled(false)
    await m.save()
    expect(m.getSnapshot().failed).toBe(true)
    expect(m.getSnapshot().enabled).toBe(false)
    expect(m.getSnapshot().dirty).toBe(true)
  })
  it('discard reverts edits', async () => {
    const b = backend({
      enabled: true,
      prices: [],
      retentionDays: 0,
      refreshSeconds: 15,
    })
    const m = createCardModel(b)
    await settle()
    m.setEnabled(false)
    m.setPricesText('m2 daily 1 2 3')
    expect(m.getSnapshot().dirty).toBe(true)
    m.discard()
    expect(m.getSnapshot().enabled).toBe(true)
    expect(m.getSnapshot().pricesText).toBe('')
    expect(m.getSnapshot().dirty).toBe(false)
  })
  it('per-field reset returns to baseline', async () => {
    const b = backend({
      enabled: true,
      prices: [],
      retentionDays: 0,
      refreshSeconds: 15,
    })
    const m = createCardModel(b)
    await settle()
    m.setEnabled(false)
    m.resetEnabled()
    expect(m.getSnapshot().enabled).toBe(true)
  })
  it('marks loadFailed when the backend is unreachable and retry reloads', async () => {
    let fail = true
    const b: ConfigBackend = {
      get: async () => (fail ? null : { enabled: false }),
      set: async () => true,
    }
    const m = createCardModel(b)
    await settle()
    expect(m.getSnapshot().loadFailed).toBe(true)
    expect(m.getSnapshot().ready).toBe(false)
    fail = false
    m.retry()
    await settle()
    expect(m.getSnapshot().loadFailed).toBe(false)
    expect(m.getSnapshot().ready).toBe(true)
    expect(m.getSnapshot().enabled).toBe(false)
  })
})

describe('createCardModel.replacePrices', () => {
  it('replaces prices and saves when other fields are valid', async () => {
    const b = backend({})
    const m = createCardModel(b)
    await settle()
    const outcome = await m.replacePrices('glm-4.5 daily 5 2 20')
    expect(outcome).toBe('saved')
    expect(m.getSnapshot().pricesText).toBe('glm-4.5 daily 5 2 20')
    expect(m.getSnapshot().dirty).toBe(false)
    expect(b.saved).toHaveLength(1)
    expect((b.saved[0] as { prices: unknown[] }).prices).toEqual([
      { provider: '', model: 'glm-4.5', days: 'daily', hours: '', hit: 5, miss: 2, out: 20 },
    ])
  })
  it('stages only (no save) when other fields are invalid', async () => {
    const b = backend({})
    const m = createCardModel(b)
    await settle()
    m.setRefreshText('99999')
    const outcome = await m.replacePrices('glm-4.5 daily 5 2 20')
    expect(outcome).toBe('staged')
    expect(b.saved).toHaveLength(0)
    expect(m.getSnapshot().pricesText).toBe('glm-4.5 daily 5 2 20')
    expect(m.getSnapshot().dirty).toBe(true)
  })
  it('reports failed when the text is invalid', async () => {
    const b = backend({})
    const m = createCardModel(b)
    await settle()
    const outcome = await m.replacePrices('glm-4.5 daily 5 2')
    expect(outcome).toBe('failed')
    expect(b.saved).toHaveLength(0)
  })
  it('reports failed when persist fails', async () => {
    const b: ConfigBackend = { get: async () => ({}), set: async () => false }
    const m = createCardModel(b)
    await settle()
    const outcome = await m.replacePrices('glm-4.5 daily 5 2 20')
    expect(outcome).toBe('failed')
    expect(m.getSnapshot().pricesText).toBe('glm-4.5 daily 5 2 20')
  })
})
