import { describe, expect, it } from 'vitest'
import {
  createCardModel,
  parsePriceLines,
  serializePriceLines,
  parseWindowsText,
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
  it('parses official lines', () => {
    const lines =
      'deepseek-v4-flash 0.10 3.0 9.0 0.05 1.5 4.5\ndeepseek-v4-pro 0.30 9.0 27.0 0.15 4.5 13.5'
    const r = parsePriceLines(lines)
    expect(r).toHaveLength(2)
    expect(r![0]).toEqual({
      model: 'deepseek-v4-flash',
      peakHit: 0.1,
      peakMiss: 3,
      peakOut: 9,
      offHit: 0.05,
      offMiss: 1.5,
      offOut: 4.5,
    })
  })
  it('rejects malformed lines', () => {
    expect(parsePriceLines('deepseek-v4-flash 0.10 3.0 9.0 0.05 1.5')).toBeNull()
    expect(parsePriceLines('deepseek-v4-flash 0.10 3.0 9.0 0.05 1.5 -1')).toBeNull()
    expect(parsePriceLines('a 1 2 3 4 5 6\nb 1 2 3 4 5 6')).toBeNull()
  })
  it('accepts empty text as empty list', () => {
    expect(parsePriceLines('')).toEqual([])
  })
})

describe('serializePriceLines', () => {
  it('round-trips', () => {
    const r = parsePriceLines('m1 1 2 3 4 5 6')
    expect(serializePriceLines(r!)).toBe('m1 1 2 3 4 5 6')
  })
})

describe('parseWindowsText', () => {
  it('parses official windows', () => {
    expect(parseWindowsText('9-12,14-18')).toEqual([
      [9, 12],
      [14, 18],
    ])
  })
  it('rejects invalid', () => {
    expect(parseWindowsText('9-12,14')).toBeNull()
    expect(parseWindowsText('')).toBeNull()
  })
})

describe('createCardModel', () => {
  it('seeds from the backend value', async () => {
    const b = backend({
      enabled: false,
      sidebarCost: false,
      peakWindows: '9-12,14-18',
      prices: [
        { model: 'm1', peakHit: 1, peakMiss: 2, peakOut: 3, offHit: 4, offMiss: 5, offOut: 6 },
      ],
      retentionDays: 7,
      refreshSeconds: 8,
    })
    const m = createCardModel(b)
    await settle()
    expect(m.getSnapshot().ready).toBe(true)
    expect(m.getSnapshot().enabled).toBe(false)
    expect(m.getSnapshot().pricesText).toBe('m1 1 2 3 4 5 6')
    expect(m.getSnapshot().retentionText).toBe('7')
    expect(m.getSnapshot().dirty).toBe(false)
    expect(m.getSnapshot().refreshSeconds).toBe(8)
    expect(m.getSnapshot().peakWindowsText).toBe('9-12,14-18')
    expect(m.getSnapshot().sidebarCost).toBe(false)
  })
  it('invalid fields block save and mark dirty', async () => {
    const m = createCardModel(backend({}))
    await settle()
    m.setWindowsText('bad')
    m.setRefreshText('99999')
    expect(m.getSnapshot().windowsInvalid).toBe(true)
    expect(m.getSnapshot().refreshInvalid).toBe(true)
    expect(m.getSnapshot().dirty).toBe(true)
    await m.save()
    expect(m.getSnapshot().failed).toBe(true)
  })
  it('save sends ONE full config and normalizes windows order', async () => {
    const b = backend({})
    const m = createCardModel(b)
    await settle()
    m.setPricesText('m1 1 2 3 4 5 6')
    m.setWindowsText('14-18,9-12')
    m.setRetentionText('30')
    m.setRefreshText('10')
    await m.save()
    expect(m.getSnapshot().failed).toBe(false)
    expect(b.saved).toHaveLength(1)
    expect(b.saved[0]).toEqual({
      enabled: true,
      sidebarCost: true,
      peakWindows: '9-12,14-18',
      prices: [
        { model: 'm1', peakHit: 1, peakMiss: 2, peakOut: 3, offHit: 4, offMiss: 5, offOut: 6 },
      ],
      retentionDays: 30,
      refreshSeconds: 10,
    })
    expect(m.getSnapshot().dirty).toBe(false)
  })
  it('save includes sidebarCost when toggled', async () => {
    const b = backend({})
    const m = createCardModel(b)
    await settle()
    expect(m.getSnapshot().sidebarCost).toBe(true)
    m.setSidebarCost(false)
    expect(m.getSnapshot().dirty).toBe(true)
    await m.save()
    expect(m.getSnapshot().failed).toBe(false)
    expect(b.saved).toHaveLength(1)
    expect((b.saved[0] as { sidebarCost: boolean }).sidebarCost).toBe(false)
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
      peakWindows: '9-12,14-18',
      prices: [],
      retentionDays: 0,
      refreshSeconds: 15,
    })
    const m = createCardModel(b)
    await settle()
    m.setEnabled(false)
    m.setWindowsText('0-24')
    expect(m.getSnapshot().dirty).toBe(true)
    m.discard()
    expect(m.getSnapshot().enabled).toBe(true)
    expect(m.getSnapshot().windowsText).toBe('9-12,14-18')
    expect(m.getSnapshot().dirty).toBe(false)
  })
  it('per-field reset returns to baseline', async () => {
    const b = backend({
      enabled: true,
      peakWindows: '9-12,14-18',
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
