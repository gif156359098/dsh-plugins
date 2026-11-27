import type { Context, Volatile } from '@deepseek-ai/cordis'
import z from '@deepseek-ai/schemastery'
import {
  readSessionRoutes,
  syncSession,
  type AllowedModelRoute,
  type CurrentSelection,
  type SyncDeps,
} from './inject-engine.js'
import {
  registerSubagentModelsRoutes,
  type RouteWebServer,
  type SubagentModelsRoutes,
} from './routes.js'
import { markVolatile, readBooleanField } from './volatile-field.js'

export const name = 'dsh-subagent-models'

export const Config = z.object({
  autoAlignOnLoad: markVolatile(z.boolean().default(false)),
})

export interface SubagentModelsSettings {
  autoAlignOnLoad: Volatile<boolean | undefined>
}

interface LoaderLike {
  await(): Promise<unknown>
}

export function apply(ctx: Context, config: SubagentModelsSettings): void {
  const get = (service: string): unknown => {
    try {
      return (ctx as unknown as { get(name: string): unknown }).get(service)
    } catch {
      return undefined
    }
  }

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

  const routes: SubagentModelsRoutes = {
    describe(sessionId) {
      const deps = buildDeps()
      const session = getSession(sessionId)
      let global: CurrentSelection = { enabled: false, allowedModels: [] as AllowedModelRoute[] }
      try {
        if (deps.selection) global = deps.selection.current()
      } catch {
        /* 服务不可用 */
      }
      const current = session ? readSessionRoutes(deps.projections, session) : null
      return {
        sessionId: sessionId ?? null,
        current,
        global,
        available: [] as { provider: string; models: string[] }[],
        autoAlign: readBooleanField(config?.autoAlignOnLoad, false),
      }
    },
    async apply(sessionId) {
      const session = getSession(sessionId)
      if (!session) {
        return { ok: false, error: { code: 'no-session', message: 'session is not loaded' } }
      }
      const deps = buildDeps()
      const result = await syncSession(deps, session)
      const current = readSessionRoutes(deps.projections, session)
      return { ok: true, result, current }
    },
  }

  // 可选自动对齐：只在会话进入内存时处理「已有 strategy 事件的旧会话」（syncSession 内 B1 守卫）。
  if (readBooleanField(config?.autoAlignOnLoad, false)) {
    const onCreated = (
      ctx as unknown as {
        on(name: string, listener: (session: unknown) => void): unknown
      }
    ).on
    try {
      onCreated.call(ctx, 'session/created', (session: unknown) => {
        try {
          void syncSession(buildDeps(), session).catch(() => undefined)
        } catch {
          /* 绝不外抛：session/created listener 抛异常会让会话打不开 */
        }
      })
    } catch {
      /* 事件总线不可用则退化为仅手动 Tab */
    }
  }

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
