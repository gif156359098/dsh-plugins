import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { Context } from '@deepseek-ai/cordis'
import { apply, UsageStatsService } from '../src/index'
import { normalizeConfig } from '../src/config-store'
import { IndexStore } from '../src/index-store'
import type { AggBucket, SessionEntry } from '../src/model'
import { localDayKey } from '../src/source/extract'

let dir: string
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'usage-host-'))
})
afterEach(() => {
  rmSync(dir, { recursive: true, force: true })
})

// P2：数据源是索引（SessionEntry.agg），不再是账本行
const HOUR = new Date(2026, 7, 14, 10, 0).getTime() // 本地时间周五 10:00（落在高峰时段内）

const PEAK_PRICES = [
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
]

function aggOf(over: Partial<AggBucket> = {}): AggBucket {
  return {
    day: localDayKey(HOUR),
    hour: new Date(HOUR).getHours(),
    provider: 'deepseek',
    model: 'deepseek-v4-flash',
    input: 1_000_000,
    cacheRead: 0,
    cacheWrite: 0,
    output: 0,
    reasoning: 0,
    count: 1,
    ...over,
  }
}

function entryOf(id: string, agg: AggBucket[], over: Partial<SessionEntry> = {}): SessionEntry {
  return {
    id,
    fingerprint: 'fp-' + id,
    sizeBytes: 1,
    captureEpoch: 1,
    status: 'indexed',
    meta: { createdAt: 0, depth: 0, isSubagent: false },
    agg,
    inheritedRows: 0,
    warnings: 0,
    ...over,
  }
}

async function storeWith(entries: SessionEntry[]): Promise<IndexStore> {
  const store = await IndexStore.open({ dir: join(dir, 'usage') })
  for (const e of entries) await store.apply(e)
  return store
}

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

describe('UsageStatsService.summary（P2：数据源是索引）', () => {
  it('高峰时段的桶按高峰价计费，并计入 costPeak', async () => {
    const store = await storeWith([entryOf('s1', [aggOf()])])
    const svc = new UsageStatsService(fakeCtx, {
      config: () => normalizeConfig({ prices: PEAK_PRICES, retentionDays: 0 }),
      store,
      now: () => HOUR,
    } as never)
    const s = await svc.summary({ range: 'all' })
    expect(s.totals.costPeak).toBeCloseTo(3.0)
    expect(s.totals.costOff).toBe(0)
    expect(s.totals.tokens).toBe(1_000_000)
    expect(s.totals.requests).toBe(1)
    await store.close()
  })

  it('时段外（凌晨 3 点）落闲时价，计入 costOff', async () => {
    const store = await storeWith([entryOf('s1', [aggOf({ hour: 3 })])])
    const svc = await new UsageStatsService(fakeCtx, {
      config: () => normalizeConfig({ prices: PEAK_PRICES, retentionDays: 0 }),
      store,
      now: () => HOUR,
    } as never)
    const s = await svc.summary({ range: 'all' })
    expect(s.totals.costPeak).toBe(0)
    expect(s.totals.costOff).toBeCloseTo(1.5)
    await store.close()
  })

  it('空索引返回零值而不是抛错，daily 为空数组', async () => {
    const store = await storeWith([])
    const svc = new UsageStatsService(fakeCtx, {
      config: () => normalizeConfig({ prices: [], retentionDays: 0 }),
      store,
      now: () => Date.now(),
    } as never)
    const s = await svc.summary({ range: 'today' })
    expect(s.totals.requests).toBe(0)
    expect(s.totals.cost).toBe(0)
    expect(s.daily).toEqual([])
    await store.close()
  })

  it('retentionDays 只过滤显示，绝不删索引里的数据（spec §14）', async () => {
    const store = await storeWith([entryOf('s1', [aggOf()])])
    const svc = new UsageStatsService(fakeCtx, {
      config: () => normalizeConfig({ prices: PEAK_PRICES, retentionDays: 1 }),
      store,
      now: () => HOUR + 30 * 86_400_000,
    } as never)
    const s = await svc.summary({ range: 'all' })
    expect(s.totals.requests).toBe(0)
    // 源数据原封不动：改回 0 天历史立刻回来
    expect(store.get('s1')?.agg).toHaveLength(1)
    await store.close()
  })

  it('failed 会话计入 meta.failedSessions，且不进 totals', async () => {
    const store = await storeWith([
      entryOf('ok', [aggOf()]),
      entryOf('bad', [], { status: 'failed', failReason: 'corrupt' }),
    ])
    const svc = new UsageStatsService(fakeCtx, {
      config: () => normalizeConfig({ prices: PEAK_PRICES, retentionDays: 0 }),
      store,
      now: () => HOUR,
    } as never)
    const s = await svc.summary({ range: 'all' })
    expect(s.meta.failedSessions).toBe(1)
    expect(s.totals.requests).toBe(1)
    await store.close()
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
