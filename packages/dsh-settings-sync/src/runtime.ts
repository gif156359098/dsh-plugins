import { join } from 'node:path'
import { resolveDshHome } from '@deepseek-ai/dsh-home-paths'
import { createSyncService } from './sync-service.js'
import type { SyncService } from './sync-service.js'
import { createGitHubProvider } from './provider.js'
import { createGitHubAuth } from './github-auth.js'
import type { AuthFetch } from './github-auth.js'
import { createGistStore } from './gist-store.js'
import type { GistFetch } from './gist-store.js'
import { createInstaller } from './installer.js'
import { createWatcher } from './watcher.js'
import { createPollLoop } from './poll-loop.js'
import { PLUGIN_DIR } from './model.js'
import { createRouteRegistrar } from './index.js'
import type { SyncRoutes } from './routes.js'

/** createRuntime 需要的 ctx 面（宿主 Context 的窄化子集，测试可伪造）。 */
export interface RuntimeContext {
  get(name: string): unknown
  on(event: string, listener: () => void): void
  /** cordis `Context.effect`：路由注销要挂到插件 fiber 上（见 createRouteRegistrar）。 */
  effect(callback: () => () => void, label?: string): unknown
}

export interface SyncRuntime {
  service: SyncService
  routes: SyncRoutes
  registrar: ReturnType<typeof createRouteRegistrar>
  dispose(): void
}

/** routes 胶水（纯函数，便于单测逐一断言透传；不得吞参数）。 */
export function createRoutesFrom(service: SyncService): SyncRoutes {
  return {
    status: () => service.status(),
    startLogin: () => service.startLogin(),
    loginStatus: () => service.loginStatus(),
    logout: () => service.logout(),
    syncNow: () => service.syncNow(),
    resolveConflict: (choice) => service.resolveConflict(choice),
    history: () => service.history(),
    restore: (version, passphrase) => service.restore(version, passphrase),
    getConfig: () => service.getConfig(),
    setConfig: (patch, oldPassphrase) => service.setConfig(patch, oldPassphrase),
  }
}

/** host 装配：service + 路由 + webServer 延迟注册 + watcher。 */
export function createRuntime(ctx: RuntimeContext): SyncRuntime {
  const dshHome = resolveDshHome()
  const dataDir = join(dshHome, 'plugins', PLUGIN_DIR)

  // AuthFetch（body 必填）与 GistFetch（body 可选）参数形状不同，共享一个
  // 接受可选 body 的实现，分别按两接口收窄。
  const rawFetch = async (
    url: string,
    init: { method: string; headers: Record<string, string>; body?: string },
  ): Promise<{ status: number; text: () => Promise<string> }> => {
    const res = await fetch(url, {
      method: init.method,
      headers: init.headers,
      body: init.body === '' ? undefined : init.body,
    })
    return { status: res.status, text: () => res.text() }
  }
  const authFetch: AuthFetch = rawFetch
  const gistFetch: GistFetch = rawFetch
  const auth = createGitHubAuth(authFetch)
  const store = createGistStore({ getToken: () => auth.getToken(), fetchImpl: gistFetch })
  const provider = createGitHubProvider({
    auth,
    store,
    fetchImpl: authFetch,
  })
  const installer = createInstaller()
  const service = createSyncService({ dshHome, dataDir, provider, installer })

  const routes: SyncRoutes = createRoutesFrom(service)

  const registrar = createRouteRegistrar(
    (name) => (name === 'syncRuntime' ? runtime : ctx.get(name)),
    (callback, label) => ctx.effect(callback, label),
  )
  const runtime: SyncRuntime = {
    service,
    routes,
    registrar,
    dispose() {},
  }

  // 启动：恢复会话 + 本地变更监听 + 云端 5min 轮询
  void service.restoreSession()
  const watcher = createWatcher({
    dirs: [dshHome, join(dshHome, 'profiles', 'web'), join(dshHome, 'plugins')],
    onChange: () => void service.handleLocalChange(),
    onError: () => {},
  })
  watcher.start()
  const pollLoop = createPollLoop(
    () => {
      // 未登录不轮询：syncNow 在未登录时抛 'not logged in'，会污染页面 error 状态
      if (provider.getToken() === null) return Promise.resolve()
      return service.syncNow().then(
        () => {},
        () => {}, // 轮询错误吞掉，status 由 syncNow catch 内部记录
      )
    },
    5 * 60 * 1000,
  )
  pollLoop.start()
  runtime.dispose = () => {
    watcher.stop()
    pollLoop.stop()
  }

  return runtime
}
