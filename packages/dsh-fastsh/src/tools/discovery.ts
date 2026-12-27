import type { Context } from '@deepseek-ai/cordis'
import { createScope, type Scope } from '@deepseek-ai/dsh-scope'
import { defineTool, type ToolDefinition } from '@deepseek-ai/dsh-tools'
import type { DiscoveryMode } from '../config.js'
import { objectSchema, outcomeSchema } from '../outcome-schema.js'
import { renderOutcome } from '../render.js'
import type { FastshRuntime } from '../runtime.js'
import { ToolError, type Outcome } from '../types.js'
import { required, withOutcome } from './common.js'

/** 常驻核心工具（始终全局注册）。 */
export const CORE_TOOLS = [
  'fastsh_run',
  'fastsh_batch',
  'fastfs_read',
  'result_page',
  'fastsh_discover',
] as const

/** 按需加载分组：组名 → 工具名列表。 */
export const TOOL_GROUPS = {
  shell_session: ['fastsh_session'],
  fs_search: ['fastfs_grep', 'fastfs_glob', 'fastfs_stat'],
  fs_write: ['fastfs_write', 'fastfs_edit', 'fastfs_patch'],
  result_full: ['result_put', 'result_get', 'result_release'],
} as const

export type ToolGroupName = keyof typeof TOOL_GROUPS
export const GROUP_NAMES = Object.keys(TOOL_GROUPS) as ToolGroupName[]
export const ON_DEMAND_TOOLS: readonly string[] = Object.values(TOOL_GROUPS).flat()

export type DiscoveryData = {
  mode: DiscoveryMode
  loaded: string[]
  alreadyLoaded: string[]
  tools: string[]
  groups: { name: string; tools: string[] }[]
}

const DISCOVERY_GROUP_SCHEMA = objectSchema({
  name: required({ type: 'string' }),
  tools: required({ type: 'array', items: { type: 'string' } }),
})

const DISCOVERY_SCHEMA = objectSchema({
  mode: required({ type: 'string' }),
  loaded: required({ type: 'array', items: { type: 'string' } }),
  alreadyLoaded: required({ type: 'array', items: { type: 'string' } }),
  tools: required({ type: 'array', items: { type: 'string' } }),
  groups: required({ type: 'array', items: DISCOVERY_GROUP_SCHEMA }),
})

function renderDiscovery(data: DiscoveryData): string {
  const lines: string[] = []
  if (data.loaded.length > 0) lines.push(`loaded: ${data.loaded.join(', ')}`)
  if (data.alreadyLoaded.length > 0) lines.push(`already loaded: ${data.alreadyLoaded.join(', ')}`)
  lines.push('groups:')
  for (const group of data.groups) lines.push(`  ${group.name}: ${group.tools.join(', ')}`)
  return lines.join('\n')
}

interface AgentLoads {
  scope: Scope
  names: Set<string>
}

export interface DiscoveryController {
  readonly tool: ToolDefinition
  /** agent 销毁时释放其 scope 内注册的按需工具。 */
  disposeAgent(agent: object): void
  /** 插件卸载时释放所有按需 scope。 */
  disposeAll(): void
  /** 某 agent 当前已加载的按需工具名（测试用）。 */
  loadedFor(agent: object): string[]
}

export interface DiscoveryOptions {
  /** 当前配置的发现模式（仅用于回报）。 */
  mode: () => DiscoveryMode
  /** 已全局注册的工具名集合；不在其中的工具在 on-demand 下按 agent 懒加载。 */
  globallyRegistered: () => ReadonlySet<string>
}

/**
 * 创建 fastsh_discover 与按 agent 的按需注册表。
 * on-demand 模式下，非核心工具在首次 discover 时注册进该 agent 的 scope；eager 模式下全部工具已全局注册。
 */
export function createDiscovery(
  ctx: Context,
  rt: FastshRuntime,
  allTools: ReadonlyMap<string, ToolDefinition>,
  options: DiscoveryOptions,
): DiscoveryController {
  const loads = new WeakMap<object, AgentLoads>()
  const agents = new Set<object>()
  const scopeFor = (agent: object): AgentLoads => {
    let entry = loads.get(agent)
    if (entry === undefined) {
      entry = { scope: createScope(ctx, agent), names: new Set() }
      loads.set(agent, entry)
      agents.add(agent)
    }
    return entry
  }
  const catalog = [...allTools.keys()]
  const groups = GROUP_NAMES.map((name) => ({ name, tools: [...TOOL_GROUPS[name]] }))

  const tool = defineTool({
    name: 'fastsh_discover',
    guidance: {
      order: 'TOOL_BASH',
      text: 'When a dsh-fastsh tool you need is not in the SDK, call fastsh_discover with group names (shell_session, fs_search, fs_write, result_full) or tool names to load it for this agent from the next model step.',
    },
    description:
      'Discover and load additional dsh-fastsh tools for this agent on demand. Pass one or more targets: a group name (' +
      GROUP_NAMES.map((name) => `'${name}' (${TOOL_GROUPS[name].join(', ')})`).join(', ') +
      ') or individual tool names. In on-demand mode the requested tools become available to the agent from the next model step; in eager mode every tool is already loaded.',
    parameters: {
      targets: {
        type: 'array',
        items: { type: 'string' },
        required: true,
        description:
          'Group names and/or tool names to load, e.g. ["fs_write"] or ["fastfs_grep", "fastsh_session"]',
      },
    },
    output: {
      schema: outcomeSchema(DISCOVERY_SCHEMA),
      render: (_args, value) => renderOutcome(value as Outcome<DiscoveryData>, renderDiscovery),
    },
    isConcurrencySafe: () => true,
    execute: withOutcome('fastsh_discover', async (args, exec) => {
      if (!Array.isArray(args.targets) || args.targets.length === 0) {
        throw new ToolError(
          'E_INVALID_ARGS',
          'targets must contain at least one group or tool name',
        )
      }
      const requested: string[] = []
      for (const target of args.targets) {
        if (Object.prototype.hasOwnProperty.call(TOOL_GROUPS, target)) {
          for (const name of TOOL_GROUPS[target as ToolGroupName]) {
            if (!requested.includes(name)) requested.push(name)
          }
          continue
        }
        if (allTools.has(target)) {
          if (!requested.includes(target)) requested.push(target)
          continue
        }
        throw new ToolError('E_INVALID_ARGS', `unknown discovery target: ${target}`, {
          details: { targets: [...GROUP_NAMES, ...catalog] },
        })
      }
      const mode = options.mode()
      const globallyRegistered = options.globallyRegistered()
      const loaded: string[] = []
      const alreadyLoaded: string[] = []
      const pending: string[] = []
      for (const name of requested) {
        if (globallyRegistered.has(name)) alreadyLoaded.push(name)
        else pending.push(name)
      }
      if (pending.length === 0) {
        return { mode, loaded, alreadyLoaded, tools: catalog, groups } satisfies DiscoveryData
      }
      const agent = (exec as unknown as { agent?: object }).agent
      if (agent === undefined) {
        throw new ToolError(
          'E_INVALID_ARGS',
          'fastsh_discover requires an agent context to load tools on demand',
        )
      }
      const entry = scopeFor(agent)
      for (const name of pending) {
        if (entry.names.has(name)) {
          alreadyLoaded.push(name)
          continue
        }
        const definition = allTools.get(name)
        if (definition === undefined) continue
        try {
          entry.scope.ctx.tools.register(definition)
        } catch (error) {
          throw new ToolError(
            'E_INTERNAL',
            `failed to load tool ${name}: ${error instanceof Error ? error.message : String(error)}`,
          )
        }
        entry.names.add(name)
        loaded.push(name)
      }
      return { mode, loaded, alreadyLoaded, tools: catalog, groups } satisfies DiscoveryData
    }),
  })

  return {
    tool,
    disposeAgent(agent: object): void {
      const entry = loads.get(agent)
      loads.delete(agent)
      agents.delete(agent)
      if (entry !== undefined) void entry.scope.dispose()
    },
    disposeAll(): void {
      for (const agent of [...agents]) {
        const entry = loads.get(agent)
        loads.delete(agent)
        if (entry !== undefined) void entry.scope.dispose()
      }
      agents.clear()
    },
    loadedFor(agent: object): string[] {
      return [...(loads.get(agent)?.names ?? [])]
    },
  }
}
