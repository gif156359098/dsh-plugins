import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { UsageStatsService } from '../src/index'
import { Ledger, type LedgerRow } from '../src/ledger'

let dir: string
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'usage-host-'))
})
afterEach(() => {
  rmSync(dir, { recursive: true, force: true })
})

const row = (over: Partial<LedgerRow> = {}): LedgerRow => ({
  v: 1,
  time: new Date(2026, 7, 14, 10, 0).getTime(),
  session: 's1',
  provider: 'deepseek',
  model: 'deepseek-v4-flash',
  input: 1_000_000,
  cacheRead: 0,
  output: 0,
  reasoning: 0,
  cacheWrite: 0,
  ...over,
})

// 简报缺陷修复：Service 构造器在 super(ctx, "usageStats") 中调用 ctx.reflect.provide，
// 测试需传入最小 Context 占位作为第一参数（生产 apply() 由 cordis 传入真实 ctx）。
const fakeCtx = { reflect: { provide: () => {} } } as never

describe('UsageStatsService.summary', () => {
  it('aggregates the ledger with live config (peak hour -> peak price)', async () => {
    const ledger = new Ledger(join(dir, 'usage.jsonl'))
    await ledger.append(row())
    const config = () => ({
      enabled: true,
      peakWindows: '9-12,14-18',
      prices: [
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
        {
          model: 'deepseek-v4-pro',
          days: 'weekday',
          hours: '9-12,14-18',
          hit: 0.3,
          miss: 9.0,
          out: 27.0,
        },
        {
          model: 'deepseek-v4-pro',
          days: 'daily',
          hours: '',
          hit: 0.15,
          miss: 4.5,
          out: 13.5,
        },
      ],
      retentionDays: 0,
      refreshSeconds: 15,
    })
    const svc = new UsageStatsService(fakeCtx, {
      config,
      ledger,
      now: () => new Date(2026, 7, 14, 12, 0).getTime(),
    } as never)
    const s = await svc.summary({ range: 'all' })
    expect(s.totals.costPeak).toBeCloseTo(3.0)
    expect(s.totals.costOff).toBe(0)
    expect(s.meta.enabled).toBe(true)
    expect(s.meta.since).toBe(row().time)
  })
  it('returns zero summary when the ledger is empty', async () => {
    const ledger = new Ledger(join(dir, 'usage.jsonl'))
    const svc = new UsageStatsService(fakeCtx, {
      config: () => ({
        enabled: true,
        peakWindows: '9-12,14-18',
        prices: [],
        retentionDays: 0,
        refreshSeconds: 15,
      }),
      ledger,
      now: () => Date.now(),
    } as never)
    const s = await svc.summary({ range: 'today' })
    expect(s.totals.requests).toBe(0)
    expect(s.totals.cost).toBe(0)
    expect(s.daily.length).toBe(1)
  })
  it('prunes when retentionDays is set', async () => {
    const ledger = new Ledger(join(dir, 'usage.jsonl'))
    await ledger.append(row({ time: 100 }))
    await ledger.append(row({ time: 200 }))
    const svc = new UsageStatsService(fakeCtx, {
      config: () => ({
        enabled: true,
        peakWindows: '9-12,14-18',
        prices: [],
        retentionDays: 1,
        refreshSeconds: 15,
      }),
      ledger,
      now: () => 200 + 86_400_000,
    } as never)
    await svc.summary({ range: 'all' })
    const { rows } = await ledger.readAll()
    expect(rows.length).toBe(1)
    expect(rows[0].time).toBe(200)
  })
  it('surfaces ledger write failures in summary meta (defaults to 0)', async () => {
    const ledger = new Ledger(join(dir, 'usage.jsonl'))
    const svc = new UsageStatsService(fakeCtx, {
      config: () => ({
        enabled: true,
        peakWindows: '9-12,14-18',
        prices: [],
        retentionDays: 0,
        refreshSeconds: 15,
      }),
      ledger,
      now: () => Date.now(),
      getWriteFailures: () => 2,
    } as never)
    const s = await svc.summary({ range: 'today' })
    expect(s.meta.writeFailures).toBe(2)
    const svc0 = new UsageStatsService(fakeCtx, {
      config: () => ({
        enabled: true,
        peakWindows: '9-12,14-18',
        prices: [],
        retentionDays: 0,
        refreshSeconds: 15,
      }),
      ledger,
      now: () => Date.now(),
    } as never)
    expect((await svc0.summary({ range: 'today' })).meta.writeFailures).toBe(0)
  })
})
