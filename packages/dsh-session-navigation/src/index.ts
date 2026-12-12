/**
 * dsh-session-navigation host 半：标签状态的持久化与本地 HTTP 路由。
 *
 * 官方会话数据只读；本插件只在 $DSH_HOME/plugins/dsh-session-navigation/
 * 的私有数据库里保存「会话 id → 标签」、自定义标签与保存视图。
 */
import { type Context, type Volatile } from '@deepseek-ai/cordis'
import z from '@deepseek-ai/schemastery'
import { resolveDshHome } from '@deepseek-ai/dsh-home-paths'
import { type NavigationState } from './data.js'
import { registerNavigationRoutes, type NavigationRoutes, type RouteWebServer } from './routes.js'
import { openJsonStateStore, openStateStore } from './sqlite-store.js'
import { markVolatile, readBooleanField } from './volatile-field.js'
import { createLineageIndex } from './lineage.js'

export const name = 'dsh-session-navigation'

export const Config = z.object({
  autoClassify: markVolatile(z.boolean().default(true)),
  showTags: markVolatile(z.boolean().default(true)),
  showRowMenu: markVolatile(z.boolean().default(true)),
  // 兼容旧配置：侧栏行尾分支计数已移除，保留字段只为接受已保存的 showBranchCount。
  showBranchCount: markVolatile(z.boolean().default(false)),
})

export interface SessionNavigationSettings {
  autoClassify: Volatile<boolean | undefined>
  showTags: Volatile<boolean | undefined>
  showRowMenu?: Volatile<boolean | undefined>
  showBranchCount?: Volatile<boolean | undefined>
}

const DEFAULTS = { autoClassify: true, showTags: true }

interface LoaderLike {
  await(): Promise<unknown>
}

function settingsOf(config: SessionNavigationSettings | undefined): typeof DEFAULTS {
  return {
    autoClassify: readBooleanField(config?.autoClassify, DEFAULTS.autoClassify),
    showTags: readBooleanField(config?.showTags, DEFAULTS.showTags),
  }
}

export async function apply(
  ctx: Context,
  config: SessionNavigationSettings | undefined,
): Promise<void> {
  const directory = resolveDshHome() + '/plugins/dsh-session-navigation'
  const lineage = createLineageIndex(resolveDshHome() + '/sessions')
  let store = await openStateStore(directory, (error) => {
    console.warn('[dsh-session-navigation] SQLite unavailable, falling back to state.json:', error)
  })
  let state: NavigationState
  try {
    state = await store.load()
  } catch (error) {
    console.warn('[dsh-session-navigation] failed to open SQLite state, using state.json:', error)
    store.close()
    store = openJsonStateStore(directory)
    state = await store.load()
  }
  let chain: Promise<unknown> = Promise.resolve()

  const update = (next: NavigationState): Promise<NavigationState> => {
    state = next
    chain = chain
      .then(() => store.save(state))
      .catch((error: unknown) => {
        console.warn('[dsh-session-navigation] failed to persist state:', error)
      })
    return chain.then(() => state)
  }

  ctx.effect(() => () => store.close(), 'dsh-session-navigation: close state store')

  const routes: NavigationRoutes = {
    current: () => state,
    update,
    autoEnabled: () => settingsOf(config).autoClassify,
    // 客户端新建分支后会带 force 重拉，绕过 host 侧 30s 缓存。
    lineage: (force) => lineage.load(force === true),
  }

  const registerRoutes = (): boolean => {
    const webServer = ctx.get('webServer') as RouteWebServer | undefined
    if (webServer === undefined || typeof webServer.register !== 'function') return false
    registerNavigationRoutes((callback, label) => ctx.effect(callback, label), webServer, routes)
    return true
  }

  if (!registerRoutes()) {
    const loader = ctx.get('loader') as LoaderLike | undefined
    if (loader !== undefined && typeof loader.await === 'function') {
      loader.await().then(
        () => {
          if (!registerRoutes()) {
            console.warn(
              '[dsh-session-navigation] webServer service missing — HTTP routes not registered',
            )
          }
        },
        () =>
          console.warn(
            '[dsh-session-navigation] webServer service missing — HTTP routes not registered',
          ),
      )
    } else {
      console.warn(
        '[dsh-session-navigation] webServer service missing — HTTP routes not registered',
      )
    }
  }
}
