import type { Context } from '@deepseek-ai/cordis'
import type { ToolDefinition } from '@deepseek-ai/dsh-tools'

export interface FakeScopeRecord {
  registered: string[]
  disposed: boolean
}

export interface FakeHostCtx {
  ctx: Context
  global: Map<string, ToolDefinition>
  scopes: FakeScopeRecord[]
  events: { name: string; listener: (...args: unknown[]) => void; options: unknown }[]
  effects: number
  dispose(): void
}

/**
 * 最小 Cordis 宿主假件：
 * - ctx.effect 立即执行并收集 disposer；
 * - ctx.tools.register 记录全局注册；
 * - ctx.plugin 模拟 createScope 的 scope fiber（extend 后带独立 tools.register）；
 * - ctx.on 记录事件订阅；ctx.get 返回调用方提供的可选服务（缺省无可选服务）。
 */
export function createFakeHostCtx(services: Record<string, unknown> = {}): FakeHostCtx {
  const global = new Map<string, ToolDefinition>()
  const scopes: FakeScopeRecord[] = []
  const events: FakeHostCtx['events'] = []
  const disposers: Array<() => void> = []
  const host: FakeHostCtx = {
    ctx: undefined as unknown as Context,
    global,
    scopes,
    events,
    effects: 0,
    dispose(): void {
      for (const dispose of disposers.splice(0).reverse()) dispose()
    },
  }
  const raw = {
    effect(fn: () => unknown) {
      host.effects += 1
      const dispose = fn()
      if (typeof dispose === 'function') disposers.push(dispose as () => void)
      return () => {}
    },
    tools: {
      register(tool: ToolDefinition) {
        global.set(tool.name, tool)
        return () => {
          global.delete(tool.name)
        }
      },
    },
    plugin() {
      const record: FakeScopeRecord = { registered: [], disposed: false }
      scopes.push(record)
      const scopedTools = {
        register(tool: ToolDefinition) {
          record.registered.push(tool.name)
          return () => {
            record.registered = record.registered.filter((name) => name !== tool.name)
          }
        },
      }
      const fiberCtx = { extend: () => ({ tools: scopedTools }) }
      return {
        ctx: fiberCtx,
        dispose: () => {
          record.disposed = true
        },
      }
    },
    on(name: string, listener: (...args: unknown[]) => void, options?: unknown) {
      events.push({ name, listener, options })
      return () => {}
    },
    get(name: string) {
      return services[name]
    },
  }
  host.ctx = raw as unknown as Context
  return host
}
