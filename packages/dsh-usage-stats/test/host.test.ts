import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { Context } from '@deepseek-ai/cordis'
import { apply, UsageStatsService } from '../src/index'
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

class FakeResponse {
  status = 0
  body = ''
  writeHead(status: number) {
    this.status = status
    return this
  }
  end(body = '') {
    this.body = body
    return this
  }
}

interface TestRoute {
  path: string
  handler: (req: { method: string }, res: unknown) => Promise<void>
}

/**
 * 起一个真实 cordis Context：由 active 插件 fiber 提供 webServer 与 llm
 * （服务提供者的 fiber 必须 ACTIVE，ctx.get 才解析得到），再跑真实 apply()，
 * 返回 GET /usage-stats/catalog 的调用入口。
 */
async function bootCatalog(llm: unknown) {
  const ctx = new Context()
  const routes: TestRoute[] = []
  const provide = (c: Context, name: string, value: unknown) =>
    (c.provide as (name: string, value: unknown) => () => void)(name, value)
  const loader = ctx.plugin({
    name: 'test-services',
    apply: (c) => {
      provide(c, 'webServer', {
        register: (route: TestRoute) => {
          routes.push(route)
          return () => {}
        },
      })
      provide(c, 'llm', llm)
    },
  })
  await loader
  await apply(ctx)
  const route = routes.find((r) => r.path === '/usage-stats/catalog')
  if (route === undefined) throw new Error('catalog route not registered')
  return {
    call: async () => {
      const res = new FakeResponse()
      await route.handler({ method: 'GET' }, res)
      return JSON.parse(res.body)
    },
  }
}

describe('UsageStatsService.summary', () => {
  it('aggregates the ledger with live config (peak hour -> peak price)', async () => {
    const ledger = new Ledger(join(dir, 'usage.jsonl'))
    await ledger.append(row())
    const config = () => ({
      enabled: true,
      prices: [
        {
          provider: '',
          model: 'deepseek-v4-flash',
          days: 'weekday',
          hours: '9-12,14-18',
          hit: 0.1,
          miss: 3.0,
          out: 9.0,
        },
        {
          provider: '',
          model: 'deepseek-v4-flash',
          days: 'daily',
          hours: '',
          hit: 0.05,
          miss: 1.5,
          out: 4.5,
        },
        {
          provider: '',
          model: 'deepseek-v4-pro',
          days: 'weekday',
          hours: '9-12,14-18',
          hit: 0.3,
          miss: 9.0,
          out: 27.0,
        },
        {
          provider: '',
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

describe('catalog 装配（loadCatalog 缓存）', () => {
  let prevHome: string | undefined
  beforeEach(() => {
    prevHome = process.env.DSH_HOME
    process.env.DSH_HOME = dir
  })
  afterEach(() => {
    if (prevHome === undefined) delete process.env.DSH_HOME
    else process.env.DSH_HOME = prevHome
  })

  it('所有来源都抛错时不缓存空目录：第二次请求真正重试', async () => {
    const listProviders = vi.fn(() => {
      throw new Error('boom')
    })
    const app = await bootCatalog({
      listProviders,
      listConfigurableProviders: () => {
        throw new Error('boom')
      },
      listModels: async () => {
        throw new Error('boom')
      },
    })
    expect(await app.call()).toEqual({ ok: true, value: { providers: [] } })
    expect(await app.call()).toEqual({ ok: true, value: { providers: [] } })
    expect(listProviders).toHaveBeenCalledTimes(2)
  })
  it('查询成功但目录为空时照常缓存 30 秒', async () => {
    const listProviders = vi.fn(() => [])
    const app = await bootCatalog({ listProviders })
    await app.call()
    await app.call()
    expect(listProviders).toHaveBeenCalledTimes(1)
  })
})

// 2026-09-24 真机事故：profile 的 lib/index.js 一被替换就热重载，旧 fiber 卸载时路由**没有**被撤销
// （register 的返回值被丢掉），新 fiber 注册同一路径撞 `webserver: duplicate exact route
// "/usage-stats/summary"` ⇒ 整个 entry 激活失败，连 `session/event` 记账监听一起停摆，
// 而旧路由留在进程里成僵尸（读 config/catalog 还能 200，summary 只回 service unavailable）。
// 修法 = 注册挂到 fiber 的 effect scope（官方 dsh-client-hmr / dsh-host-open-in-app 同构）；
// 这条测试钉住"卸载即注销"，防止有人再把 ctx.effect 拆掉。
describe('路由注册随 fiber 卸载注销（热重载不再撞 duplicate route）', () => {
  it('fiber dispose 时每条已注册路由都被撤销', async () => {
    const prevHome = process.env.DSH_HOME
    process.env.DSH_HOME = dir
    try {
      const ctx = new Context()
      const registered: string[] = []
      const disposed: string[] = []
      const services = ctx.plugin({
        name: 'test-services',
        apply: (c) => {
          ;(c.provide as (name: string, value: unknown) => () => void)('webServer', {
            register: (route: { path: string }) => {
              registered.push(route.path)
              return () => void disposed.push(route.path)
            },
          })
        },
      })
      await services
      const fiber = ctx.plugin({ name: 'usage-stats-under-test', apply: (c) => apply(c) })
      await fiber
      expect(registered).toContain('/usage-stats/summary')
      expect(disposed).toEqual([])
      await fiber.dispose()
      expect([...disposed].sort()).toEqual([...registered].sort())
    } finally {
      if (prevHome === undefined) delete process.env.DSH_HOME
      else process.env.DSH_HOME = prevHome
    }
  })
})
