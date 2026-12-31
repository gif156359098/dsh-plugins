import type { Context } from '@deepseek-ai/cordis'
import type { ToolDefinition } from '@deepseek-ai/dsh-tools'
import { Config, readSettings, type FastshConfig, type ResolvedSettings } from './config.js'
import { createOfficialToolOverrides } from './official-tools.js'
import { FastshRuntime } from './runtime.js'
import { createDiscovery, CORE_TOOLS } from './tools/discovery.js'
import { createFileTools } from './tools/file.js'
import { createResultTools } from './tools/result.js'
import { createShellTools } from './tools/shell.js'
import { registerEngineRoutes } from './server/routes.js'

export const name = 'dsh-fastsh'

export const inject = ['tools']

export { Config }
export type { FastshConfig }

interface EventsLike {
  on(name: string, listener: (...args: unknown[]) => void, options?: unknown): () => unknown
}

/**
 * dsh-fastsh host 入口：
 * - 注册 FastSH 执行工具（fastsh_run / fastsh_batch / fastsh_session）、只读与写入文件工具、结果引用工具；
 * - eager（默认）模式下启动即全局注册全部工具；on-demand 模式下只全局注册核心工具，其余由 fastsh_discover 按 agent scope 懒加载；
 * - replaceOfficialTools 开启时，在 PTC + FastSH 健康的 agent 上隐藏官方同类工具并改写其 guidance（内存中，可随开关/卸载恢复）；
 * - preserveOfficialBash 开启时保留官方 bash 及其 guidance，便于与 Niubash 等带沙箱的执行器共存；
 * - 所有注册都挂在 fiber effect 上，插件卸载时自动注销并关闭常驻 fastsh.exe 与结果存储。
 */
export function apply(ctx: Context, config?: FastshConfig): void {
  const getSettings = (): ResolvedSettings => readSettings(config)
  const rt = new FastshRuntime(ctx, getSettings)
  // 版本管理路由（webServer 可选注入；headless 环境静默跳过）。
  registerEngineRoutes(ctx, rt.engine)
  const allTools = new Map<string, ToolDefinition>()
  for (const tool of [...createShellTools(rt), ...createFileTools(rt), ...createResultTools(rt)]) {
    allTools.set(tool.name, tool)
  }
  const overrides = createOfficialToolOverrides(ctx, rt, getSettings)
  const globallyRegistered = new Set<string>()
  const discovery = createDiscovery(ctx, rt, allTools, {
    mode: () => getSettings().discoveryMode,
    globallyRegistered: () => globallyRegistered,
  })
  allTools.set(discovery.tool.name, discovery.tool)

  const eager = getSettings().discoveryMode === 'eager'
  const coreNames: readonly string[] = CORE_TOOLS
  const register = (tool: ToolDefinition): void => {
    if (globallyRegistered.has(tool.name)) return
    ctx.effect(() => ctx.tools.register(tool), `dsh-fastsh: ${tool.name}`)
    globallyRegistered.add(tool.name)
  }
  for (const tool of allTools.values()) {
    if (eager || coreNames.includes(tool.name)) register(tool)
  }
  // 对已有 agent 立即同步一次官方工具替换状态。
  void overrides.syncAll()

  // agent 销毁时释放其按需工具 scope 并解除官方工具隐藏。
  const eventBus = ctx as unknown as EventsLike
  eventBus.on(
    'agent/disposed',
    (payload) => {
      const candidate = (payload as { agent?: unknown } | undefined)?.agent
      const agent = candidate !== null && typeof candidate === 'object' ? candidate : undefined
      if (agent !== undefined) {
        discovery.disposeAgent(agent)
        overrides.handleDisposed(agent)
      }
    },
    { global: true },
  )

  // 插件卸载：解除官方工具隐藏、释放所有按需 scope，关闭常驻 worker 并清理结果存储。
  ctx.effect(
    () => () => {
      overrides.dispose()
      discovery.disposeAll()
      void rt.close()
    },
    'dsh-fastsh: runtime',
  )
}
