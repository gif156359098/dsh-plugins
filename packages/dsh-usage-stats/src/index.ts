import { Context, Service } from '@deepseek-ai/cordis'
import { resolveDshHome } from '@deepseek-ai/dsh-home-paths'
import { summarize, type Range, type Summary } from './aggregate'
import { Ledger } from './ledger'
import { Recorder } from './recorder'
import { ConfigStore, normalizeConfig, type UsageStatsConfig } from './config-store'
import { collectModelNames, type ModelLibraryLike } from './collect-models'
import {
  routeCatalog,
  routeConfig,
  routeSummary,
  routeSyncPrices,
  type Catalog,
  type CatalogProvider,
  type UsageRoutes,
} from './routes'
import { createSyncPriceRoutes } from './sync-wiring'
import type { Session, SessionEvent } from '@deepseek-ai/dsh-session'

export const name = 'dsh-usage-stats'

// 0.1.7-alpha.1：官方 settings 服务重写（SettingsProvider → SettingsForms），
// installSection 删除、settings namespace 改为 profile 条目 id。本插件配置自管
// （usage/config.json + /usage-stats/* 路由），没有 settings schema，故这里既无
// NS 也无 Config —— 旧版注册空 schema 只为让设置系统 serve 该 namespace；
// 0.1.7 的插件页配置区完全由 plugins.bundle.config 槽位注册驱动，不再需要它。

export type { UsageStatsConfig } from './config-store'

export interface UsageStatsDeps {
  config: () => UsageStatsConfig
  ledger: Ledger
  now?: () => number
  /** Current ledger-append failure count (degradation reporting, spec §6). */
  getWriteFailures?: () => number
}

export class UsageStatsService extends Service {
  private readonly config: () => UsageStatsConfig
  private readonly ledger: Ledger
  private readonly now: () => number
  private readonly getWriteFailures: () => number

  constructor(ctx: Context, deps: UsageStatsDeps) {
    super(ctx, 'usageStats')
    this.config = deps.config
    this.ledger = deps.ledger
    this.now = deps.now ?? (() => Date.now())
    this.getWriteFailures = deps.getWriteFailures ?? (() => 0)
  }

  async summary(payload: { range?: Range } = {}): Promise<Summary> {
    const cfg = this.config()
    if (cfg.retentionDays > 0) {
      const cutoff = this.now() - cfg.retentionDays * 86_400_000
      await this.ledger.prune(cutoff)
    }
    const { rows, corrupted } = await this.ledger.readAll()
    return summarize(rows, {
      range: payload.range ?? 'today',
      now: this.now(),
      prices: cfg.prices,
      enabled: cfg.enabled,
      corruptedCount: corrupted,
      writeFailures: this.getWriteFailures(),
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
  const ledgerPath = resolveDshHome() + '/usage/usage.jsonl'
  const configPath = resolveDshHome() + '/usage/config.json'
  const ledger = new Ledger(ledgerPath)
  const configStore = new ConfigStore(configPath)

  // In-memory live config: seeded from disk at startup, replaced on save.
  let config: UsageStatsConfig = normalizeConfig(await configStore.load())
  // ctx.inject: settings 是异步可用的 service（提供者需先加载文档），直接
  // ctx.settings 访问会因未声明 inject 报错；回调在 settings 可用后执行，
  // 加载时序无关（settings 缺席时仅无设置卡片，其余功能照常）。
  // Degradation reporting (spec §6): ledger append failures are surfaced as a
  // log line (ctx.logger.warn, console.warn as fallback) AND as a counter the
  // usageStats service exposes in Summary.meta.writeFailures (page hint).
  const writeFailures = { count: 0 }
  const recorder = new Recorder({
    isEnabled: () => config.enabled,
    ledger,
    onAppendFailure: (error) => {
      writeFailures.count += 1
      const detail = error instanceof Error ? error.message : String(error)
      const msg = '[dsh-usage-stats] ledger append failed: ' + detail
      if (ctx.logger !== undefined) ctx.logger.warn(msg)
      else console.warn(msg)
    },
  })
  ctx.on('session/event', (session: Session, event: SessionEvent) => {
    recorder.handleEvent(session, event)
  })

  ctx.plugin(UsageStatsService, {
    config: () => config,
    ledger,
    getWriteFailures: () => writeFailures.count,
  } as UsageStatsDeps)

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
  // 路由 + 各自模型，含从未使用过的）+ 账本中出现过的模型 + 价格表已配置
  // 的模型（去重、最多 MAX_MODELS）。服务按请求解析：加载顺序无关，
  // llm 缺席时自动回退账本 + 价格表。
  const collectModels = (): Promise<string[]> =>
    collectModelNames({
      library: ctx.get('llm') as ModelLibraryLike | undefined,
      ledgerModels: async () => (await ledger.readAll()).rows.map((row) => row.model),
      priceModels: () => config.prices.map((p) => p.model),
    })
  const syncRoutes = createSyncPriceRoutes((name) => ctx.get(name), collectModels)

  // 路由必须挂在 fiber 的 effect scope 上（官方所有注册点都是
  // `ctx.effect(() => ctx.webServer.register({…}), '<label>')`）。dsh-host-webserver 的
  // register 返回注销函数，裸调用（丢掉返回值）时 fiber 卸载**不会**撤销路由 ——
  // profile 产物一变就热重载，新 fiber 注册同一路径即
  // `webserver: duplicate exact route "/usage-stats/summary"` ⇒ 该 entry 激活失败
  // （连带 `session/event` 记账监听一起失效），旧路由却留在进程里成僵尸。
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
  } else {
    console.warn('[dsh-usage-stats] webServer service missing — HTTP routes not registered')
  }
}
