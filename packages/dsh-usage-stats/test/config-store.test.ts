import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { ConfigStore, DEFAULT_CONFIG, normalizeConfig } from '../src/config-store'

let dir: string
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'usage-config-'))
})
afterEach(() => {
  rmSync(dir, { recursive: true, force: true })
})

describe('normalizeConfig', () => {
  it('fills defaults for empty input', () => {
    expect(normalizeConfig({})).toEqual(DEFAULT_CONFIG)
    expect(normalizeConfig(null)).toEqual(DEFAULT_CONFIG)
    expect(normalizeConfig(undefined)).toEqual(DEFAULT_CONFIG)
  })
  it('keeps valid values', () => {
    const cfg = normalizeConfig({
      enabled: false,
      sidebarCost: false,
      peakWindows: '8-10,20-22',
      prices: [
        { model: 'm-x', peakHit: 1, peakMiss: 2, peakOut: 3, offHit: 4, offMiss: 5, offOut: 6 },
      ],
      retentionDays: 30,
      refreshSeconds: 60,
    })
    expect(cfg.enabled).toBe(false)
    expect(cfg.sidebarCost).toBe(false)
    expect(cfg.peakWindows).toBe('8-10,20-22')
    expect(cfg.prices).toEqual([
      { model: 'm-x', peakHit: 1, peakMiss: 2, peakOut: 3, offHit: 4, offMiss: 5, offOut: 6 },
    ])
    expect(cfg.retentionDays).toBe(30)
    expect(cfg.refreshSeconds).toBe(60)
  })
  it('rejects malformed windows, prices, and out-of-range numbers', () => {
    const cfg = normalizeConfig({
      peakWindows: '99-100',
      prices: [
        { model: 'x', peakHit: -1, peakMiss: 0, peakOut: 0, offHit: 0, offMiss: 0, offOut: 0 },
        { model: 'ok-m', peakHit: 1, peakMiss: 2, peakOut: 3, offHit: 4, offMiss: 5, offOut: 6 },
        'junk',
      ],
      retentionDays: 999999,
      refreshSeconds: -5,
      enabled: 'yes',
      sidebarCost: 'yes',
    })
    expect(cfg.peakWindows).toBe(DEFAULT_CONFIG.peakWindows)
    expect(cfg.prices).toEqual([
      { model: 'ok-m', peakHit: 1, peakMiss: 2, peakOut: 3, offHit: 4, offMiss: 5, offOut: 6 },
    ])
    expect(cfg.retentionDays).toBe(0)
    expect(cfg.refreshSeconds).toBe(DEFAULT_CONFIG.refreshSeconds)
    expect(cfg.enabled).toBe(true)
    expect(cfg.sidebarCost).toBe(true)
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
  it('round-trips a saved config', async () => {
    const file = join(dir, 'usage', 'config.json')
    const store = new ConfigStore(file)
    const cfg = { ...DEFAULT_CONFIG, enabled: false, retentionDays: 7, refreshSeconds: 0 }
    expect(await store.save(cfg)).toBe(true)
    expect(await store.load()).toEqual(cfg)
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
    expect(loaded.peakWindows).toBe(DEFAULT_CONFIG.peakWindows)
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
