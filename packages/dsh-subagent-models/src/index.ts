import type { Context, Volatile } from '@deepseek-ai/cordis'
import z from '@deepseek-ai/schemastery'
import {
  readSessionRoutes,
  syncSession,
  type AllowedModelRoute,
  type CurrentSelection,
  type SyncDeps,
} from './inject-engine.js'
import { providerIndex, readCatalog } from './catalog.js'
import {
  applyGlobalSync,
  mergeCatalog,
  type GlobalSyncMode,
  type SettingsWriter,
} from './global-sync.js'
import { computeSyncState, sameRouteSet, type SyncState } from './state.js'
import {
  registerSubagentModelsRoutes,
  type RouteWebServer,
  type SubagentModelsRoutes,
} from './routes.js'
import { markVolatile, readBooleanField, readStringField } from './volatile-field.js'

export const name = 'dsh-subagent-models'

/** 官方「子代理模型选择」配置所在的 profile 条目 id（写入与订阅都用它）。 */
export const SETTINGS_NS = 'subagent-model-selection-settings'

export const Config = z.object({
  /** 会话打开时把「已有策略」的旧会话快照自动对齐到全局（默认关）。 */
  autoAlignOnLoad: markVolatile(z.boolean().default(false)),
  /** 模型目录变化时自动把全局列表对齐到目录（默认关）。 */
  autoSyncGlobal: markVolatile(z.boolean().default(false)),
  /** 全局同步模式：add 保留手工排除项；full 直接等于目录。 */
  globalSyncMode: markVolatile(z.union(['add', 'full']).default('add')),
})

export interface SubagentModelsSettings {
  autoAlignOnLoad: Volatile<boolean | undefined>
  autoSyncGlobal: Volatile<boolean | undefined>
  globalSyncMode: Volatile<string | undefined>
}

interface LoaderLike {
  await(): Promise<unknown>
}

interface EventsLike {
  on(name: string, listener: (...args: unknown[]) => void): () => void
}

/** 全局同步去抖窗口：模型目录可能连续多次宣告更新。 */
const AUTO_SYNC_DEBOUNCE_MS = 800

export function apply(ctx: Context, config: SubagentModelsSettings): void {
  const get = (service: string): unknown => {
    try {
      return (ctx as unknown as { get(name: string): unknown }).get(service)
    } catch {
      return undefined
    }
  }

  const mode = (): GlobalSyncMode =>
    readStringField(config?.globalSyncMode, 'add') === 'full' ? 'full' : 'add'

  const buildDeps = (): SyncDeps => ({
    projections: get('sessionProjections'),
    projectionCache: get('sessionProjectionCache') as
      { write(session: unknown): Promise<unknown> } | undefined,
    selection: get('subagentModelSelection') as { current(): CurrentSelection } | undefined,
    providers: undefined,
  })

  const getSession = (sessionId: string | undefined): unknown => {
    if (!sessionId) return undefined
    const sessions = get('sessions') as { get?(id: string): unknown } | undefined
    if (!sessions || typeof sessions.get !== 'function') return undefined
    try {
      return sessions.get(sessionId)
    } catch {
      return undefined
    }
  }

  const readGlobal = (): { enabled: boolean; routes: AllowedModelRoute[] } => {
    const selection = get('subagentModelSelection') as { current(): CurrentSelection } | undefined
    if (!selection || typeof selection.current !== 'function') return { enabled: false, routes: [] }
    try {
      const current = selection.current()
      return { enabled: current.enabled, routes: current.allowedModels.map((r) => ({ ...r })) }
    } catch {
      return { enabled: false, routes: [] }
    }
  }

  const buildState = async (sessionId: string | undefined): Promise<SyncState> => {
    const deps = buildDeps()
    const catalog = await readCatalog(get('llm'))
    const global = readGlobal()
    const session = getSession(sessionId)
    const sessionRoutes = session ? readSessionRoutes(deps.projections, session) : null
    // 差异用与实际写入完全相同的合并函数算，保证「显示的数字」= 「会写的数字」。
    const merged = mergeCatalog(global.routes, catalog, mode())
    return computeSyncState({
      sessionId: sessionId ?? null,
      session: sessionRoutes,
      global,
      catalog,
      mode: mode(),
      globalDiff: { added: merged.added, removed: merged.removed },
    })
  }

  const syncGlobalNow = async (target: GlobalSyncMode) => {
    const catalog = await readCatalog(get('llm'))
    const global = readGlobal()
    const merged = mergeCatalog(global.routes, catalog, target)
    return applyGlobalSync({
      settings: get('settings') as SettingsWriter | undefined,
      namespace: SETTINGS_NS,
      merged,
      mode: target,
      current: global.routes,
    })
  }

  const syncSessionNow = async (session: unknown) => syncSession(buildDeps(), session)

  const routes: SubagentModelsRoutes = {
    async describe(sessionId) {
      return buildState(sessionId)
    },
    async sync(input) {
      const global = readGlobal()
      if (!global.enabled) {
        return {
          ok: false,
          error: { code: 'disabled', message: 'subagent model selection is disabled' },
        }
      }
      const session = getSession(input.sessionId)
      if (!session) {
        return { ok: false, error: { code: 'no-session', message: 'session is not loaded' } }
      }
      const result: {
        global?: unknown
        session?: unknown
        state?: SyncState
      } = {}
      if (input.target === 'global' || input.target === 'both') {
        result.global = await syncGlobalNow(input.mode ?? mode())
      }
      if (input.target === 'session' || input.target === 'both') {
        result.session = await syncSessionNow(session)
      }
      result.state = await buildState(input.sessionId)
      return { ok: true, ...result }
    },
  }

  // ── 自动对齐：会话打开时（仅已有策略事件的旧会话，守卫在 syncSession 内） ──────────
  if (readBooleanField(config?.autoAlignOnLoad, false)) {
    const events = ctx as unknown as EventsLike
    try {
      if (typeof events.on === 'function') {
        events.on('session/created', (session) => {
          try {
            void syncSessionNow(session).catch(() => undefined)
          } catch {
            /* 绝不外抛：session/created listener 抛异常会让会话打不开 */
          }
        })
      }
    } catch {
      /* 事件总线不可用则退化为手动入口 */
    }
  }

  // ── 自动跟随：模型目录变化 → 按设置模式更新全局列表 ────────────────────────────
  if (readBooleanField(config?.autoSyncGlobal, false)) {
    const events = ctx as unknown as EventsLike
    let timer: ReturnType<typeof setTimeout> | undefined
    const schedule = (): void => {
      if (timer !== undefined) clearTimeout(timer)
      timer = setTimeout(() => {
        timer = undefined
        void syncGlobalNow(mode()).catch(() => undefined)
      }, AUTO_SYNC_DEBOUNCE_MS)
      // 卸载时清掉待执行的定时器，避免 fiber 已销毁后写配置。
      void timer
    }
    ctx.effect(
      () => () => {
        if (timer !== undefined) clearTimeout(timer)
        timer = undefined
      },
      'dsh-subagent-models: auto sync timer',
    )
    try {
      if (typeof events.on === 'function') {
        events.on('llm/models-updated', schedule)
        events.on('llm/adapters-updated', schedule)
      }
    } catch {
      /* 事件总线不可用则退化为手动命令 */
    }
  }

  // ── HTTP 路由（客户端 Icon 读取状态 / 手动应用） ────────────────────────────────
  const registerRoutes = (): boolean => {
    const webServer = get('webServer') as RouteWebServer | undefined
    if (!webServer || typeof webServer.register !== 'function') return false
    registerSubagentModelsRoutes(
      (callback, label) => ctx.effect(callback, label),
      webServer,
      routes,
    )
    return true
  }

  if (!registerRoutes()) {
    const loader = get('loader') as LoaderLike | undefined
    if (loader && typeof loader.await === 'function') {
      loader.await().then(
        () => {
          if (!registerRoutes()) {
            console.warn('[dsh-subagent-models] webServer service missing — routes not registered')
          }
        },
        () =>
          console.warn('[dsh-subagent-models] webServer service missing — routes not registered'),
      )
    } else {
      console.warn('[dsh-subagent-models] webServer service missing — routes not registered')
    }
  }
}

export { providerIndex, sameRouteSet }
