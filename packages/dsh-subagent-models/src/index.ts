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
  findNamespace,
  mergeCatalog,
  namespaceRevision,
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

/** 全局同步失败原因 → 可直接展示给用户的中文说明。 */
const GLOBAL_FAILURE_TEXT: Record<string, string> = {
  'empty-catalog': '未读到模型目录（LLM 服务不可用）',
  'no-settings': '设置服务不可用',
  'namespace-missing': '找不到「子代理模型选择」的配置条目',
  'write-refused': '配置写入被拒绝（可能被并发修改，请重试）',
}

function recordOf(value: unknown): Record<string, unknown> | undefined {
  return value !== null && typeof value === 'object'
    ? (value as Record<string, unknown>)
    : undefined
}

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

  /** 官方服务的两种历史面：0.2.x 只有 allowedRoutes()，旧版才有 current()。 */
  interface SelectionLike {
    allowedRoutes?(): AllowedModelRoute[] | undefined
    current?(): CurrentSelection
  }

  /**
   * 读取全局子代理模型列表。
   *
   * 2026-12-01 真机事故：官方 `SubagentModelSelectionConfig` 只有 `allowedRoutes()` 与
   * `defaultRoute()`，**没有 current()**。此前一直调 current()，异常被 catch 吞掉，
   * 全局列表恒为空 ⇒ 差异恒为「0 → N」⇒ 同步后界面毫无变化、图标永远亮着。
   * 现在按官方真实面读，并保留两条同级兜底（旧版 current()、直接读设置条目）。
   */
  const readGlobal = (): { enabled: boolean; routes: AllowedModelRoute[] } => {
    const selection = get('subagentModelSelection') as SelectionLike | undefined

    // ① 官方 0.2.x：allowedRoutes() —— 未启用时返回 undefined
    if (selection !== undefined && typeof selection.allowedRoutes === 'function') {
      try {
        const routes = selection.allowedRoutes()
        if (Array.isArray(routes)) {
          return {
            enabled: true,
            routes: routes.map((r) => ({ provider: r.provider, model: r.model })),
          }
        }
        return { enabled: false, routes: [] }
      } catch {
        // enabled=true 但列表为空/畸形：继续往下读设置里的原始值
      }
    }

    // ② 旧版兜底
    if (selection !== undefined && typeof selection.current === 'function') {
      try {
        const current = selection.current()
        return {
          enabled: current.enabled,
          routes: current.allowedModels.map((r) => ({ provider: r.provider, model: r.model })),
        }
      } catch {
        /* 继续 ③ */
      }
    }

    // ③ 直接读设置条目的 value（服务缺失或不认识时）
    try {
      const settings = get('settings') as SettingsWriter | undefined
      const descriptor = findNamespace(settings?.describe?.({ redactSecrets: true }), SETTINGS_NS)
      if (descriptor !== undefined) {
        const value = recordOf(descriptor.value)
        const enabled = value?.enabled === true
        const list = Array.isArray(value?.allowedModels) ? value.allowedModels : []
        const routes: AllowedModelRoute[] = []
        for (const item of list) {
          const route = recordOf(item)
          if (typeof route?.provider !== 'string' || typeof route.model !== 'string') continue
          routes.push({ provider: route.provider, model: route.model })
        }
        return { enabled, routes }
      }
    } catch {
      /* 诊断路径，失败即返回空 */
    }
    return { enabled: false, routes: [] }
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

  /** 只读诊断：把「设置服务 / 目标配置条目 / revision」一次说清楚（排查写入失败用）。 */
  const diag = async (): Promise<unknown> => {
    const settings = get('settings') as SettingsWriter | undefined
    const out: {
      settingsAvailable: boolean
      namespace: string
      found: boolean
      revision: number | null
      namespaces: string[]
      globalEnabled: boolean
      mode: GlobalSyncMode
      catalogProviders: number
      globalRoutes?: number
      selectionApi?: string
      catalogRoutes?: number
      catalogOk?: boolean
    } = {
      settingsAvailable: settings !== undefined && typeof settings.describe === 'function',
      namespace: SETTINGS_NS,
      found: false,
      revision: null,
      namespaces: [],
      globalEnabled: readGlobal().enabled,
      globalRoutes: readGlobal().routes.length,
      mode: mode(),
      catalogProviders: 0,
    }
    try {
      const catalog = await readCatalog(get('llm'))
      out.catalogProviders = catalog.providers.length
      out.catalogRoutes = catalog.routes.length
      out.catalogOk = catalog.ok
    } catch {
      /* 目录读取失败：保持 0，由 catalogOk=false 表达 */
    }
    const selection = get('subagentModelSelection') as
      { allowedRoutes?: unknown; current?: unknown } | undefined
    out.selectionApi =
      selection === undefined
        ? 'missing'
        : typeof selection.allowedRoutes === 'function'
          ? 'allowedRoutes'
          : typeof selection.current === 'function'
            ? 'current'
            : 'unknown'
    if (!out.settingsAvailable) return out
    try {
      const d = settings!.describe({ redactSecrets: true })
      const list = Array.isArray(d) ? d : ([] as unknown[])
      out.namespaces = list.map((x) => String((x as { ns?: unknown }).ns ?? '?'))
      const rev = namespaceRevision(d, SETTINGS_NS)
      out.found = rev !== undefined
      out.revision = rev ?? null
    } catch {
      /* 诊断尽力而为 */
    }
    return out
  }

  const routes: SubagentModelsRoutes = {
    diag,
    async describe(sessionId) {
      return buildState(sessionId)
    },
    async sync(input) {
      const needsSession = input.target !== 'global'
      const session = needsSession ? getSession(input.sessionId) : undefined
      if (needsSession && !session) {
        return { ok: false, error: { code: 'no-session', message: 'session is not loaded' } }
      }
      const result: {
        global?: unknown
        session?: unknown
        state?: SyncState
      } = {}
      if (input.target === 'global' || input.target === 'both') {
        const globalOutcome = await syncGlobalNow(input.mode ?? mode())
        result.global = globalOutcome
        // 失败必须回错误信封：否则客户端以为成功（用户看到的是「命令执行了、配置没变」）。
        if (globalOutcome.status === 'failed') {
          const reason = globalOutcome.reason ?? 'unknown'
          // 配置条目名写错时，把宿主实际可用的 ns 打出来，免得只能靠猜。
          if (reason === 'namespace-missing') {
            try {
              const d = (get('settings') as SettingsWriter | undefined)?.describe({
                redactSecrets: true,
              })
              const names = Array.isArray(d)
                ? d.map((x: unknown) => String((x as { ns?: unknown }).ns ?? '?'))
                : []
              console.warn(
                '[dsh-subagent-models] 找不到配置条目 "' +
                  SETTINGS_NS +
                  '"，宿主可用的有：' +
                  (names.join(', ') || '(空)'),
              )
            } catch {
              /* 诊断失败不阻塞错误返回 */
            }
          }
          console.warn('[dsh-subagent-models] 全局同步失败：' + reason)
          return {
            ok: false,
            error: { code: 'global-sync-failed', message: GLOBAL_FAILURE_TEXT[reason] ?? reason },
            state: await buildState(input.sessionId),
          }
        }
      }
      if ((input.target === 'session' || input.target === 'both') && session) {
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
