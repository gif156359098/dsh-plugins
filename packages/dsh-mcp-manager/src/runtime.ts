import { createRouteRegistrar } from './index.js'
import type { McpRoutes } from './routes.js'
import { createMcpRoutes, createMcpWiring, type McpWiring } from './wiring.js'

/** createRuntime 需要的 ctx 面（宿主 Context 的窄化子集，测试可伪造）。 */
export interface RuntimeContext {
  get(name: string): unknown
  on(event: string, listener: () => void): void
  /** cordis `Context.effect`：路由注销要挂到插件 fiber 上（见 createRouteRegistrar）。 */
  effect(callback: () => () => void, label?: string): unknown
}

/** host 装配产物：wiring + 路由 + 注册表 + tools/change 刷新入口。 */
export interface McpRuntime {
  wiring: McpWiring
  routes: McpRoutes
  registrar: ReturnType<typeof createRouteRegistrar>
  refreshStatus(): void
}

/**
 * 装配 wiring + 路由注册表（从 apply 拆出，测试可独立驱动）。
 * 决策：不注册 cordis 服务——插件自有对象经闭包 get 解析（'mcpManagerRuntime' /
 * 'mcpManagerWiring' 不进入 ctx 反射表），其余服务名回落到 ctx.get。
 */
export function createRuntime(ctx: RuntimeContext): McpRuntime {
  const wiring = createMcpWiring(
    (name) => ctx.get(name),
    (event, listener) => ctx.on(event, listener),
  )
  const get = (name: string): unknown => {
    if (name === 'mcpManagerRuntime') return runtime
    if (name === 'mcpManagerWiring') return wiring
    return ctx.get(name)
  }
  const runtime: McpRuntime = {
    wiring,
    routes: createMcpRoutes(get),
    registrar: createRouteRegistrar(get, (callback, label) => ctx.effect(callback, label)),
    refreshStatus: () => wiring.tracker.refresh(),
  }
  // tools/change 接线兜底（wiring 的 tracker 已通过 on 订阅，此处显式再挂一次；
  // 走窄化接口规避 cordis Context.on 的 keyof Events 事件名约束）
  ctx.on('tools/change', () => runtime.refreshStatus())
  return runtime
}
