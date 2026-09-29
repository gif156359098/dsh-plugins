import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { ConfigStore, DEFAULT_CONFIG, normalizeConfig } from '../src/config-store'
import type { PriceRule } from '../src/pricing'

let dir: string
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'usage-config-'))
})
afterEach(() => {
  rmSync(dir, { recursive: true, force: true })
})

const v2 = (over: Partial<PriceRule> = {}): PriceRule => ({
  provider: '',
  model: 'm-x',
  days: 'daily',
  hours: '',
  hit: 1,
  miss: 2,
  out: 3,
  ...over,
})

describe('normalizeConfig', () => {
  it('fills defaults for empty input', () => {
    expect(normalizeConfig({})).toEqual(DEFAULT_CONFIG)
    expect(normalizeConfig(null)).toEqual(DEFAULT_CONFIG)
    expect(normalizeConfig(undefined)).toEqual(DEFAULT_CONFIG)
  })
  it('keeps valid v2 price rules', () => {
    const cfg = normalizeConfig({
      enabled: false,
      sidebarMetric: 'off',
      prices: [v2({ model: 'glm-4.5', days: 'mon-fri', hours: '9-12' })],
      retentionDays: 30,
      refreshSeconds: 60,
    })
    expect(cfg.enabled).toBe(false)
    expect(cfg.sidebarMetric).toBe('off')
    expect(cfg.prices).toEqual([v2({ model: 'glm-4.5', days: 'weekday', hours: '9-12' })])
    expect(cfg.retentionDays).toBe(30)
    expect(cfg.refreshSeconds).toBe(60)
  })
  it('rejects malformed v2 rules and dirty entries', () => {
    const cfg = normalizeConfig({
      prices: [
        { model: 'x', days: 'daily', hours: '', hit: -1, miss: 0, out: 0 },
        { model: 'ok-m', days: 'nope', hours: '', hit: 1, miss: 2, out: 3 },
        { model: 'ok-m2', days: 'daily', hours: '9-12,14', hit: 1, miss: 2, out: 3 },
        v2({ model: 'ok-m3' }),
        'junk',
      ],
    })
    expect(cfg.prices).toEqual([v2({ model: 'ok-m3' })])
  })
  it('保留 provider 字段并规范化', () => {
    const cfg = normalizeConfig({
      prices: [
        {
          provider: 'uino',
          model: 'gpt-5.6-terra',
          days: 'daily',
          hours: '',
          hit: 1,
          miss: 2,
          out: 3,
        },
        { model: 'm', days: 'weekday', hours: '9-12', hit: 4, miss: 5, out: 6 },
      ],
    })
    expect(cfg.prices).toEqual([
      {
        provider: 'uino',
        model: 'gpt-5.6-terra',
        days: 'daily',
        hours: '',
        hit: 1,
        miss: 2,
        out: 3,
      },
      { provider: '', model: 'm', days: 'weekday', hours: '9-12', hit: 4, miss: 5, out: 6 },
    ])
  })
  it('丢弃非法条目而非整表回退', () => {
    const cfg = normalizeConfig({
      prices: [
        { provider: 'a/b', model: 'm', days: 'daily', hours: '', hit: 1, miss: 2, out: 3 },
        { provider: 'uino', model: 'm', days: 'daily', hours: '', hit: 1, miss: 2, out: 3 },
      ],
    })
    expect(cfg.prices).toHaveLength(1)
    expect(cfg.prices[0].provider).toBe('uino')
  })
  it('所有条目都非法时回退默认价格表（空价格表兜底）', () => {
    const cfg = normalizeConfig({
      prices: [
        { provider: 'a/b', model: 'm', days: 'daily', hours: '', hit: 1, miss: 2, out: 3 },
        { provider: 'uino', model: '', days: 'daily', hours: '', hit: 1, miss: 2, out: 3 },
        { provider: 'uino', model: 'm', days: 'nope', hours: '', hit: 1, miss: 2, out: 3 },
        'junk',
      ],
    })
    expect(cfg.prices).toEqual(DEFAULT_CONFIG.prices)
  })
})

describe('ConfigStore', () => {
  it('returns defaults when the file is missing', async () => {
    const store = new ConfigStore(join(dir, 'nope', 'config.json'))
    expect(await store.load()).toEqual(DEFAULT_CONFIG)
  })
  it('returns defaults on corrupt JSON', async () => {
    const file = join(dir, 'config.json')
    const { writeFileSync } = await import('node:fs')
    writeFileSync(file, '{not json', 'utf8')
    const store = new ConfigStore(file)
    expect(await store.load()).toEqual(DEFAULT_CONFIG)
  })
  it('round-trips a saved config (v2 rules preserved)', async () => {
    const file = join(dir, 'usage', 'config.json')
    const store = new ConfigStore(file)
    const cfg: typeof DEFAULT_CONFIG = {
      ...DEFAULT_CONFIG,
      enabled: false,
      retentionDays: 7,
      refreshSeconds: 0,
      prices: [v2({ model: 'glm-4.5', days: 'daily', hours: '', hit: 5, miss: 2, out: 20 })],
    }
    expect(await store.save(cfg)).toBe(true)
    expect(await store.load()).toEqual(cfg)
  })
  it('normalizes hand-edited content on load', async () => {
    const file = join(dir, 'config.json')
    const { writeFileSync } = await import('node:fs')
    writeFileSync(file, JSON.stringify({ enabled: false, retentionDays: 99999 }), 'utf8')
    const store = new ConfigStore(file)
    const loaded = await store.load()
    expect(loaded.enabled).toBe(false)
    expect(loaded.retentionDays).toBe(0)
  })
})
describe('normalizeConfig ui', () => {
  it('keeps valid ui prefs', () => {
    const cfg = normalizeConfig({ ui: { metric: 'tokens', unit: 'cn', chart: 'line' } })
    expect(cfg.ui).toEqual({ metric: 'tokens', unit: 'cn', chart: 'line', priceView: 'lines' })
  })
  it('falls back per-field for invalid or missing ui values', () => {
    expect(normalizeConfig({ ui: { metric: 'bogus', unit: 3, chart: null } }).ui).toEqual({
      metric: 'cost',
      unit: 'km',
      chart: 'bar',
      priceView: 'lines',
    })
    expect(normalizeConfig({ ui: 'junk' }).ui).toEqual({
      metric: 'cost',
      unit: 'km',
      chart: 'bar',
      priceView: 'lines',
    })
    expect(normalizeConfig({}).ui).toEqual({
      metric: 'cost',
      unit: 'km',
      chart: 'bar',
      priceView: 'lines',
    })
  })
  it('priceView 非法值回退 lines', () => {
    expect(normalizeConfig({ ui: { priceView: 'table' } }).ui.priceView).toBe('table')
    expect(normalizeConfig({ ui: { priceView: 'nope' } }).ui.priceView).toBe('lines')
    expect(normalizeConfig({}).ui.priceView).toBe('lines')
  })
  it('keeps other fields when ui is present', () => {
    const cfg = normalizeConfig({
      ui: { metric: 'tokens', unit: 'cn', chart: 'line' },
      refreshSeconds: 30,
    })
    expect(cfg.refreshSeconds).toBe(30)
    expect(cfg.ui.chart).toBe('line')
  })
})

describe('sidebarMetric 迁移（spec §14 / P2 Task 2）', () => {
  it('旧配置 sidebarCost=true ⇒ 落 tokens（不做 true→cost 机械映射）', () => {
    const cfg = normalizeConfig({ sidebarCost: true } as never)
    expect(cfg.sidebarMetric).toBe('tokens')
    expect('sidebarCost' in cfg).toBe(false)
  })
  it('旧配置 sidebarCost=false ⇒ 同样落 tokens（旧值只用于识别"是老配置"）', () => {
    expect(normalizeConfig({ sidebarCost: false } as never).sidebarMetric).toBe('tokens')
  })
  it('新字段合法值原样保留', () => {
    expect(normalizeConfig({ sidebarMetric: 'cost' }).sidebarMetric).toBe('cost')
    expect(normalizeConfig({ sidebarMetric: 'off' }).sidebarMetric).toBe('off')
  })
  it('新字段非法值回落 tokens', () => {
    expect(normalizeConfig({ sidebarMetric: 'nope' } as never).sidebarMetric).toBe('tokens')
  })
  it('默认配置是 tokens', () => {
    expect(DEFAULT_CONFIG.sidebarMetric).toBe('tokens')
  })
})

describe('enabled / retentionDays 的语义（spec §14）', () => {
  it('enabled 默认 true；显式 false 被保留（= 停止索引新数据，已有索引照常显示）', () => {
    expect(normalizeConfig({}).enabled).toBe(true)
    expect(normalizeConfig({ enabled: false }).enabled).toBe(false)
  })
  it('retentionDays 仍是 0..3650 的整数，非法回落 0（= 查询过滤，不删源数据）', () => {
    expect(normalizeConfig({ retentionDays: 30 }).retentionDays).toBe(30)
    expect(normalizeConfig({ retentionDays: -1 } as never).retentionDays).toBe(0)
    expect(normalizeConfig({ retentionDays: 99999 } as never).retentionDays).toBe(0)
    expect(normalizeConfig({}).retentionDays).toBe(0)
  })
})
