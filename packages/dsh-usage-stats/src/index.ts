import { Context, Service } from '@deepseek-ai/cordis'
import z from '@deepseek-ai/schemastery'
import type {} from '@deepseek-ai/dsh-settings'
import { resolveDshHome } from '@deepseek-ai/dsh-home-paths'
import { summarize, type Range, type Summary } from './aggregate'
import { Ledger } from './ledger'
import { parsePeakWindows } from './pricing'
import { Recorder } from './recorder'
import { ConfigStore, normalizeConfig, type UsageStatsConfig } from './config-store'
import { routeConfig, routeSummary, routeSyncPrices, type UsageRoutes } from './routes'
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
    const windows = parsePeakWindows(cfg.peakWindows) ?? [
      [9, 12],
      [14, 18],
    ]
    return summarize(rows, {
      range: payload.range ?? 'today',
      now: this.now(),
      prices: cfg.prices,
      windows,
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
  }
  // AI 同步价格表：优先检索的模型清单 = 账本中实际出现过的模型 +
  // 价格表已配置的模型（去重、最多 20 个）。
  const collectModels = async (): Promise<string[]> => {
    const seen = new Set<string>()
    try {
      const { rows } = await ledger.readAll()
      for (const row of rows) seen.add(row.model)
    } catch {
      /* ledger 读取失败不阻断同步（仍可用价格表模型） */
    }
    for (const p of config.prices) seen.add(p.model)
    return [...seen].slice(0, 20)
  }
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
      path: '/usage-stats/sync-prices',
      handler: routeSyncPrices({ ...routes, syncPrices: syncRoutes.syncPrices }),
    })
  } else {
    console.warn('[dsh-usage-stats] webServer service missing — HTTP routes not registered')
  }
}
