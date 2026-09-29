import { rename } from 'node:fs/promises'
import { Context, Service } from '@deepseek-ai/cordis'
import { resolveDshHome } from '@deepseek-ai/dsh-home-paths'
import { ConfigStore, normalizeConfig, type UsageStatsConfig } from './config-store'
import { collectModelNames, type ModelLibraryLike } from './collect-models'
import { IndexStore } from './index-store'
import { query, type QueryResult, type Range } from './query'
import {
  routeCatalog,
  routeConfig,
  routeSessionDetail,
  routeStatus,
  routeSummary,
  routeSyncPrices,
  type Catalog,
  type CatalogProvider,
  type UsageRoutes,
} from './routes'
import { ScanJob } from './source/scan-job'
import {
  loadOfficialReader,
  verifySample,
  type OfficialReader,
  type VerifyReport,
} from './source/verify'
import { createSyncPriceRoutes } from './sync-wiring'
import type { Session } from '@deepseek-ai/dsh-session'

export const name = 'dsh-usage-stats'

// 0.1.7-alpha.1：官方 settings 服务重写（SettingsProvider → SettingsForms），
// installSection 删除、settings namespace 改为 profile 条目 id。本插件配置自管
// （usage/config.json + /usage-stats/* 路由），没有 settings schema，故这里既无
// NS 也无 Config —— 旧版注册空 schema 只为让设置系统 serve 该 namespace；
// 0.1.7 的插件页配置区完全由 plugins.bundle.config 槽位注册驱动，不再需要它。
//
// P2 起数据源是**会话文件**（spec §16.3 路线 B′）：自读帧解析 + 落盘索引，
// 官方 persistence 只作抽样校验。session/event 从「记账」降级为「标脏」。

export type { UsageStatsConfig } from './config-store'

export interface UsageStatsDeps {
  config: () => UsageStatsConfig
  store: IndexStore
  now?: () => number
}

export class UsageStatsService extends Service {
  private readonly config: () => UsageStatsConfig
  private readonly store: IndexStore
  private readonly now: () => number

  constructor(ctx: Context, deps: UsageStatsDeps) {
    super(ctx, 'usageStats')
    this.config = deps.config
    this.store = deps.store
    this.now = deps.now ?? (() => Date.now())
  }

  async summary(payload: { range?: Range } = {}): Promise<QueryResult> {
    const cfg = this.config()
    // enabled=false ⇒ 停止索引新数据，但已有索引照常显示；retentionDays 只过滤显示（spec §14）
    return query(this.store.entries(), {
      range: payload.range ?? 'today',
      now: this.now(),
      prices: cfg.prices,
      retentionDays: cfg.retentionDays,
      degraded: this.store.degraded,
      enabled: cfg.enabled,
    })
  }
}

interface WebServerLike {
  register(route: {
    kind: 'exact'
    path: string
    handler: (req: never, res: never) => void
  }): () => void
}

/** 一条 exact 路由的 handler 形状（register 参数里的那一项）。 */
type RouteHandler = Parameters<WebServerLike['register']>[0]['handler']

/**
 * DSH 模型库（llm service）的窄化面：live 路由 + 可配置目录 + 各自模型。
 * 只做 duck typing（不 import DSH llm 包类型），方法缺失或抛错时逐源降级，
 * 目录为空不影响统计与定价。
 */
interface LlmCatalogLike {
  listProviders(): readonly { id: string; name: string }[]
  listConfigurableProviders?(): readonly { provider: string; displayName: string }[]
  listModels(provider: string): Promise<readonly { id: string; name?: string }[]>
}

export async function apply(ctx: Context): Promise<void> {
  const usageDir = resolveDshHome() + '/usage'
  const configStore = new ConfigStore(usageDir + '/config.json')

  // In-memory live config: seeded from disk at startup, replaced on save.
  let config: UsageStatsConfig = normalizeConfig(await configStore.load())

  // 旧账本归档（spec §14）：只改名、不导入、不 union —— 会话语料是它的严格超集，
  // 合并必然重复计数。改名失败（文件被占用 / 已归档）一律忽略，不影响启动。
  await rename(usageDir + '/usage.jsonl', usageDir + '/usage.jsonl.pre-sessions.bak').catch(
    () => undefined,
  )

  const store = await IndexStore.open({ dir: usageDir })
  ctx.effect(() => () => void store.close(), 'dsh-usage-stats: index-store')

  // live 会话游标：给 scan-job 的一致性重试用（spec §7.3）。sessions 缺席时返回 null。
  const lastSeqOf = (id: string): number | null => {
    const sessions = ctx.get('sessions') as
      { get(sessionId: string): { seq?: number } | undefined } | undefined
    if (sessions === undefined || typeof sessions.get !== 'function') return null
    try {
      const live = sessions.get(id)
      return typeof live?.seq === 'number' ? live.seq : null
    } catch {
      return null
    }
  }

  // 官方抽样校验（spec §7.2b）：每轮全量冷扫结束后抽 8 个会话与官方实现对拍。
  // 校验是附加防线，缺席（官方包解析不到）绝不能让统计缺席 —— 但要把 note 透出到 status，
  // 否则"悄悄不跑"等于没装这条防线。
  const sessionsRoot = resolveDshHome() + '/sessions'
  let verifyReport: VerifyReport = { checked: 0, skipped: 0, mismatched: [] }
  let readerPromise: Promise<OfficialReader | null> | null = null
  const runVerify = (): void => {
    void (async () => {
      try {
        readerPromise ??= loadOfficialReader(sessionsRoot)
        const official = await readerPromise
        verifyReport = await verifySample(
          official,
          store.entries().map((e) => ({ id: e.id, generation: e.generation ?? 0 })),
          (id) => (store.get(id)?.agg ?? []).reduce((a, b) => a + b.count, 0),
        )
        if (verifyReport.mismatched.length > 0) {
          const msg =
            '[dsh-usage-stats] 官方抽样校验不一致（自读 vs 官方）: ' +
            JSON.stringify(verifyReport.mismatched)
          if (ctx.logger !== undefined) ctx.logger.warn(msg)
          else console.warn(msg)
        }
      } catch {
        verifyReport = { checked: 0, skipped: 0, mismatched: [], note: 'verify crashed' }
      }
    })()
  }

  const job = new ScanJob({
    root: sessionsRoot,
    store,
    lastSeqOf,
    onProgress: (p) => {
      if (p.phase === 'done' && p.scope === 'all') runVerify()
    },
  })

  // session/event 从「记账」降级为「标脏 + 防抖重读」（spec §4.2）。绝不在此写行。
  const dirtyTimers = new Map<string, NodeJS.Timeout>()
  const schedule = (id: string): void => {
    if (!config.enabled) return
    job.markDirty(id)
    const prev = dirtyTimers.get(id)
    if (prev !== undefined) clearTimeout(prev)
    dirtyTimers.set(
      id,
      setTimeout(() => {
        dirtyTimers.delete(id)
        void job.start('today')
      }, 1500),
    )
  }
  ctx.on('session/event', (session: Session) => {
    schedule(session.id)
  })
  ctx.on('session/flush', (session: Session) => {
    if (config.enabled) job.markDirty(session.id)
  })
  // 会话离开 store 前做最终 capture（spec §4.2）。disposed 是通知不是屏障，故不 await。
  ctx.on('session/disposed', () => {
    if (config.enabled) void job.start('today')
  })
  ctx.effect(
    () => () => {
      for (const t of dirtyTimers.values()) clearTimeout(t)
      dirtyTimers.clear()
      job.abort()
    },
    'dsh-usage-stats: scan-job',
  )

  ctx.plugin(UsageStatsService, { config: () => config, store } as UsageStatsDeps)

  // 供应商/模型目录（GET /usage-stats/catalog）：llm 是异步可用 service，
  // 用 ctx.inject 拿引用——apply 内直接访问 ctx.llm 会在并行加载时序下抛
  // 「cannot get property "llm" without inject」；回调在 llm 可用后执行，
  // service 缺席（或注入回调抛错）时保持 undefined → 目录为空。
  let llmCatalog: LlmCatalogLike | undefined
  ctx.inject(['llm'], (llmCtx) => {
    llmCatalog = llmCtx.llm as LlmCatalogLike
  })

  const CATALOG_TTL_MS = 30_000
  const MAX_MODELS_PER_PROVIDER = 200
  // 只缓存「成功装配」的目录：装配中途抛错不写缓存，下一次请求立即重试；
  // 单个来源失败只降级为空，不阻断其他来源。
  let catalogCache: { at: number; value: Catalog } | null = null
  const loadCatalog = async (): Promise<Catalog> => {
    const now = Date.now()
    if (catalogCache !== null && now - catalogCache.at < CATALOG_TTL_MS) return catalogCache.value
    const llm = llmCatalog
    if (llm === undefined) return { providers: [] }
    const providers: CatalogProvider[] = []
    const seen = new Set<string>()
    // 本轮是否发生过查询错误（实例形状不符 / 方法抛错）。全部来源都失败时
    // 返回的空目录**不写缓存**：一次瞬时故障不能被放大成 30 秒的「没有任何
    // 供应商/模型」（用户在这段时间里怎么刷新都看不到目录）。
    let failed = false
    try {
      for (const p of llm.listProviders()) {
        if (seen.has(p.id)) continue
        seen.add(p.id)
        providers.push({ id: p.id, name: p.name, models: [] })
      }
    } catch {
      failed = true
      /* 目录不可用：忽略该来源 */
    }
    try {
      for (const entry of llm.listConfigurableProviders?.() ?? []) {
        if (seen.has(entry.provider)) continue
        seen.add(entry.provider)
        providers.push({ id: entry.provider, name: entry.displayName, models: [] })
      }
    } catch {
      failed = true
      /* 同上 */
    }
    for (const provider of providers) {
      try {
        const models = await llm.listModels(provider.id)
        provider.models = models.slice(0, MAX_MODELS_PER_PROVIDER).map((m) => ({
          id: m.id,
          name: m.name,
        }))
      } catch {
        failed = true
        provider.models = []
      }
    }
    const value: Catalog = { providers }
    // 失败且合并结果为空 → 不缓存（下一次请求真正重试）；部分来源成功、
    // 或查询成功但目录确实为空 → 照常缓存 30s。
    if (failed && providers.length === 0) return value
    catalogCache = { at: now, value }
    return value
  }

  // Official extension point (dsh-host-webserver): exact routes beat the /api
  // prefix route and the SPA fallback, so the plugin serves its own JSON
  // endpoints without any CLI patch.
  const routes: UsageRoutes = {
    summary: (range) => {
      // 首次扫描的触发点 ①（spec §7.2）：懒启动、不 await —— 立刻用已索引的部分作答，
      // 扫描在后台推进。绝不放在插件 load 时（那会抢占 agent loop）。
      if (config.enabled && job.progress.phase === 'idle') void job.start('all')
      const svc = ctx.get('usageStats') as UsageStatsService | undefined
      if (svc === undefined) throw new Error('usage-stats service unavailable')
      return svc.summary({ range })
    },
    getConfig: () => config,
    setConfig: async (next) => {
      const ok = await configStore.save(next)
      if (ok) config = next
      return ok
    },
    catalog: loadCatalog,
  }
  // AI 同步价格表：优先检索的模型清单 = DSH 模型库（llm 服务的 provider
  // 路由 + 各自模型，含从未使用过的）+ 索引中出现过的模型 + 价格表已配置
  // 的模型（去重、最多 MAX_MODELS）。服务按请求解析：加载顺序无关，
  // llm 缺席时自动回退索引 + 价格表。
  const collectModels = (): Promise<string[]> =>
    collectModelNames({
      library: ctx.get('llm') as ModelLibraryLike | undefined,
      indexModels: async () => [
        ...new Set(store.entries().flatMap((e) => e.agg.map((b) => b.model))),
      ],
      priceModels: () => config.prices.map((p) => p.model),
    })
  const syncRoutes = createSyncPriceRoutes((name) => ctx.get(name), collectModels)

  // 路由必须挂在 fiber 的 effect scope 上（官方所有注册点都是
  // `ctx.effect(() => ctx.webServer.register({…}), '<label>')`）。dsh-host-webserver 的
  // register 返回注销函数，裸调用（丢掉返回值）时 fiber 卸载**不会**撤销路由 ——
  // profile 产物一变就热重载，新 fiber 注册同一路径即
  // `webserver: duplicate exact route "/usage-stats/summary"` ⇒ 该 entry 激活失败
  // （连带 `session/event` 标脏监听一起失效），旧路由却留在进程里成僵尸。
  const webServer = ctx.get('webServer') as WebServerLike | undefined
  if (webServer !== undefined && typeof webServer.register === 'function') {
    const mount = (path: string, handler: RouteHandler): void => {
      ctx.effect(
        () => webServer.register({ kind: 'exact', path, handler }),
        `dsh-usage-stats: ${path}`,
      )
    }
    mount('/usage-stats/summary', routeSummary(routes))
    mount('/usage-stats/config', routeConfig(routes))
    mount('/usage-stats/catalog', routeCatalog(routes))
    mount(
      '/usage-stats/sync-prices',
      routeSyncPrices({ ...routes, syncPrices: syncRoutes.syncPrices }),
    )
    mount(
      '/usage-stats/status',
      routeStatus({
        status: () => ({
          available: true,
          backend: 'files',
          degraded: store.degraded,
          progress: job.progress,
          failedSessions: store.entries().filter((e) => e.status === 'failed').length,
          unknownGenerations: job.progress.unknownGenerations,
          badFrames: 0,
          suspectSessions: verifyReport.mismatched.length,
          ...(verifyReport.note !== undefined ? { verifyNote: verifyReport.note } : {}),
        }),
      }),
    )
    mount(
      '/usage-stats/session-detail',
      routeSessionDetail({
        detail: async (id, limit) => {
          const entry = store.get(id)
          if (entry === undefined) return null
          const rows = await store.readDetail(id, limit)
          return { id, meta: entry.meta, rows, total: rows.length }
        },
      }),
    )
  } else {
    console.warn('[dsh-usage-stats] webServer service missing — HTTP routes not registered')
  }
}
