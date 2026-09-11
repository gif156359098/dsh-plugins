import { Context, Service } from '@deepseek-ai/cordis'
import z from '@deepseek-ai/schemastery'
import type {} from '@deepseek-ai/dsh-settings'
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

// rc.7 契约：settings.plugin.item 卡片按「宿主 serve 的 settings namespace」派发
// （keyed slot，key = namespace）。本插件配置自管（config.json + HTTP 路由，不走
// settings 系统），此处仅注册 namespace 让 Plugins 页能派发设置卡片；schema 为
// 空对象，无读写，setSource/onChange 空转（同 dsh-desktop 模式）。
export const NS = 'usage-stats'

/** Presence schema（见上）：usage-stats 配置不经 settings 系统读写。 */
export const Config = z.object({})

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
  ctx.inject(['settings'], (settingsCtx) => {
    settingsCtx.settings.installSection(ctx, NS, Config, config, {
      setSource: () => {},
      onChange: () => {},
    })
  })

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

  const webServer = ctx.get('webServer') as WebServerLike | undefined
  if (webServer !== undefined && typeof webServer.register === 'function') {
    webServer.register({
      kind: 'exact',
      path: '/usage-stats/summary',
      handler: routeSummary(routes),
    })
    webServer.register({ kind: 'exact', path: '/usage-stats/config', handler: routeConfig(routes) })
    webServer.register({
      kind: 'exact',
      path: '/usage-stats/catalog',
      handler: routeCatalog(routes),
    })
    webServer.register({
      kind: 'exact',
      path: '/usage-stats/sync-prices',
      handler: routeSyncPrices({ ...routes, syncPrices: syncRoutes.syncPrices }),
    })
  } else {
    console.warn('[dsh-usage-stats] webServer service missing — HTTP routes not registered')
  }
}
