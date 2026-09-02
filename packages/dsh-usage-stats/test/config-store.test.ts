import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { ConfigStore, DEFAULT_CONFIG, normalizeConfig } from '../src/config-store'
import { DEFAULT_PEAK_WINDOWS, matchPriceAt, type PriceRule } from '../src/pricing'

let dir: string
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'usage-config-'))
})
afterEach(() => {
  rmSync(dir, { recursive: true, force: true })
})

const v2 = (over: Partial<PriceRule> = {}): PriceRule => ({
  model: 'm-x',
  days: 'daily',
  hours: '',
  hit: 1,
  miss: 2,
  out: 3,
  ...over,
})

const legacy = (over: Record<string, unknown> = {}): Record<string, unknown> => ({
  model: 'm-x',
  peakHit: 1,
  peakMiss: 2,
  peakOut: 3,
  offHit: 4,
  offMiss: 5,
  offOut: 6,
  ...over,
})

describe('normalizeConfig', () => {
  it('fills defaults for empty input', () => {
    expect(normalizeConfig({})).toEqual(DEFAULT_CONFIG)
    expect(normalizeConfig(null)).toEqual(DEFAULT_CONFIG)
    expect(normalizeConfig(undefined)).toEqual(DEFAULT_CONFIG)
  })
  it('keeps valid v2 price rules (legacy peakWindows field is dropped)', () => {
    const cfg = normalizeConfig({
      enabled: false,
      sidebarCost: false,
      peakWindows: '8-10,20-22',
      prices: [v2({ model: 'glm-4.5', days: 'mon-fri', hours: '9-12' })],
      retentionDays: 30,
      refreshSeconds: 60,
    })
    expect(cfg.enabled).toBe(false)
    expect(cfg.sidebarCost).toBe(false)
    expect('peakWindows' in cfg).toBe(false)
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
})

describe('normalizeConfig legacy migration', () => {
  it('expands a legacy 6-column row into weekday+hours peak and daily fallback', () => {
    const cfg = normalizeConfig({
      peakWindows: '9-12,14-18',
      prices: [legacy({ model: 'deepseek-v4-flash' })],
    })
    expect(cfg.prices).toEqual([
      {
        model: 'deepseek-v4-flash',
        days: 'weekday',
        hours: '9-12,14-18',
        hit: 1,
        miss: 2,
        out: 3,
      },
      {
        model: 'deepseek-v4-flash',
        days: 'daily',
        hours: '',
        hit: 4,
        miss: 5,
        out: 6,
      },
    ])
    // 周末记录（旧语义：周六/周日全天闲时）→ daily 兜底
    const sunday = matchPriceAt(
      'deepseek-v4-flash',
      new Date(2026, 7, 16, 10).getTime(),
      cfg.prices,
    )
    expect(sunday?.miss).toBe(5)
  })
  it('uses the legacy peakWindows when migrating (invalid -> default window)', () => {
    const cfg = normalizeConfig({ peakWindows: 'bad', prices: [legacy()] })
    expect(cfg.prices[0].hours).toBe(DEFAULT_PEAK_WINDOWS)
  })
  it('rejects legacy rows with negative numbers', () => {
    const cfg = normalizeConfig({ prices: [legacy({ peakHit: -1 })] })
    expect(cfg.prices).toEqual(DEFAULT_CONFIG.prices)
  })
  it('prices keep the legacy model name untouched', () => {
    const cfg = normalizeConfig({ prices: [legacy({ model: 'deepseek-v4-pro' })] })
    expect(cfg.prices[0].model).toBe('deepseek-v4-pro')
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
  it('migrates legacy price rows on load', async () => {
    const file = join(dir, 'config.json')
    const { writeFileSync } = await import('node:fs')
    writeFileSync(
      file,
      JSON.stringify({
        enabled: false,
        peakWindows: '9-12,14-18',
        prices: [legacy({ model: 'deepseek-v4-flash' })],
      }),
      'utf8',
    )
    const store = new ConfigStore(file)
    const loaded = await store.load()
    expect(loaded.enabled).toBe(false)
    expect(loaded.prices).toEqual([
      {
        model: 'deepseek-v4-flash',
        days: 'weekday',
        hours: '9-12,14-18',
        hit: 1,
        miss: 2,
        out: 3,
      },
      {
        model: 'deepseek-v4-flash',
        days: 'daily',
        hours: '',
        hit: 4,
        miss: 5,
        out: 6,
      },
    ])
  })
  it('normalizes hand-edited content on load', async () => {
    const file = join(dir, 'config.json')
    const { writeFileSync } = await import('node:fs')
    writeFileSync(
      file,
      JSON.stringify({ enabled: false, peakWindows: 'bad', retentionDays: 99999 }),
      'utf8',
    )
    const store = new ConfigStore(file)
    const loaded = await store.load()
    expect(loaded.enabled).toBe(false)
    expect('peakWindows' in loaded).toBe(false)
    expect(loaded.retentionDays).toBe(0)
  })
})
describe('normalizeConfig ui', () => {
  it('keeps valid ui prefs', () => {
    const cfg = normalizeConfig({ ui: { metric: 'tokens', unit: 'cn', chart: 'line' } })
    expect(cfg.ui).toEqual({ metric: 'tokens', unit: 'cn', chart: 'line' })
  })
  it('falls back per-field for invalid or missing ui values', () => {
    expect(normalizeConfig({ ui: { metric: 'bogus', unit: 3, chart: null } }).ui).toEqual({
      metric: 'cost',
      unit: 'km',
      chart: 'bar',
    })
    expect(normalizeConfig({ ui: 'junk' }).ui).toEqual({ metric: 'cost', unit: 'km', chart: 'bar' })
    expect(normalizeConfig({}).ui).toEqual({ metric: 'cost', unit: 'km', chart: 'bar' })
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
