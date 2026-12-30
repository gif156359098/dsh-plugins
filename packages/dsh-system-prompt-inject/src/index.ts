import type { Context } from '@deepseek-ai/cordis'
import type {} from '@deepseek-ai/dsh-system-prompt'
import type {} from '@deepseek-ai/dsh-agent-preset-registry'
import { Config, readConfig, type InjectConfigInput } from './config.js'
import { listPresets, type PresetRegistryLike } from './presets.js'
import { registerPresetRoutes, type PresetListResponse, type RouteWebServer } from './routes.js'
import { SECTION_NAME, createSectionText, sectionOrder } from './section.js'
import type { AssembleContext } from '@deepseek-ai/dsh-system-prompt'

export const name = 'dsh-system-prompt-inject'
export { Config }

/** Cordis 服务注入：等官方 ctx.systemPrompt 就绪后再注册 section。 */
export const inject = ['systemPrompt']

declare module '@deepseek-ai/cordis' {
  interface Events {
    /** 配置 volatile 字段写入后由 loader 发出；paths 为相对条目配置的路径段列表。 */
    'loader/volatile-update'(paths: readonly (readonly string[])[]): void
  }
}

interface LoaderLike {
  await(): Promise<unknown>
}

/**
 * 插件入口：注册一个独立的系统提示词 section，内容由配置决定；
 * 另注册预设列表路由供配置页展示生效范围。
 * @param ctx - cordis 上下文
 * @param config - volatile 配置包装
 */
export function apply(ctx: Context, config: InjectConfigInput | undefined): void {
  const get = (service: string): unknown => {
    try {
      return ctx.get(service)
    } catch {
      return undefined
    }
  }
  const read = () => readConfig(config)

  const readPresetId = (context: AssembleContext): string | null => {
    const extras = context as AssembleContext & { agent?: { session?: unknown } }
    const session = context.session ?? extras.agent?.session
    if (session === undefined || session === null) return null
    const registry = get('agentPresets') as PresetRegistryLike | undefined
    if (registry === undefined || typeof registry.presetForSession !== 'function') return null
    try {
      return registry.presetForSession(session)
    } catch {
      return null // 服务异常：按无预设记录处理
    }
  }

  const sectionText = createSectionText(read, readPresetId)

  // 位置变更需要重新注册 section（order 在注册时固定）；其余字段由 text 回调实时读取。
  let disposeSection: (() => void) | undefined
  const mount = (): void => {
    disposeSection?.()
    disposeSection = undefined
    const systemPrompt = ctx.systemPrompt
    disposeSection = systemPrompt.section({
      name: SECTION_NAME,
      order: sectionOrder(systemPrompt, read().position),
      text: sectionText,
      interpolate: false,
    })
  }

  ctx.effect(() => {
    mount()
    return () => {
      disposeSection?.()
      disposeSection = undefined
    }
  }, 'dsh-system-prompt-inject: section')

  ctx.on('loader/volatile-update', (paths) => {
    if (paths.some((path) => path.includes('position'))) mount()
  })

  // 预设列表路由：webServer 可能晚于本插件就绪，拿不到时等 loader 稳定后重试一次。
  const readPresets = async (): Promise<PresetListResponse> => {
    const registry = get('agentPresets') as PresetRegistryLike | undefined
    if (registry === undefined || typeof registry.list !== 'function') {
      return { available: false, presets: [] }
    }
    try {
      return { available: true, presets: await listPresets(registry) }
    } catch {
      return { available: true, presets: [] } // 列表失败：返回空列表，配置页照常可用
    }
  }

  let routesRegistered = false
  const registerRoutes = (): boolean => {
    if (routesRegistered) return true
    const webServer = get('webServer') as RouteWebServer | undefined
    if (webServer === undefined || typeof webServer.register !== 'function') return false
    registerPresetRoutes((callback, label) => ctx.effect(callback, label), webServer, readPresets)
    routesRegistered = true
    return true
  }
  const onMissingRoutes = (): void => {
    console.warn(
      '[dsh-system-prompt-inject] webServer service missing — preset list route not registered',
    )
  }
  if (!registerRoutes()) {
    const loader = get('loader') as LoaderLike | undefined
    if (loader !== undefined && typeof loader.await === 'function') {
      void loader.await().then(
        () => {
          if (!registerRoutes()) onMissingRoutes()
        },
        () => {}, // 其它插件失败不代表 webServer 缺失
      )
    } else {
      onMissingRoutes()
    }
  }
}
