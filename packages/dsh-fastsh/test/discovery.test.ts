// @vitest-environment node
import { describe, expect, it } from 'vitest'
import type { ToolDefinition } from '@deepseek-ai/dsh-tools'
import type { FastshRuntime } from '../src/runtime.js'
import type { Outcome } from '../src/types.js'
import {
  CORE_TOOLS,
  GROUP_NAMES,
  ON_DEMAND_TOOLS,
  TOOL_GROUPS,
  createDiscovery,
  type DiscoveryData,
} from '../src/tools/discovery.js'
import { createFakeHostCtx } from './helpers/fake-ctx.js'

type AnyOutcome = Outcome<DiscoveryData>

const ALL_NAMES = [...CORE_TOOLS, ...ON_DEMAND_TOOLS]

function createCatalog(): Map<string, ToolDefinition> {
  const map = new Map<string, ToolDefinition>()
  for (const name of ALL_NAMES) map.set(name, { name } as unknown as ToolDefinition)
  return map
}

function createSetup(mode: 'on-demand' | 'eager' = 'on-demand') {
  const host = createFakeHostCtx()
  const allTools = createCatalog()
  const globalNames = new Set<string>(mode === 'eager' ? ALL_NAMES : CORE_TOOLS)
  const discovery = createDiscovery(host.ctx, {} as FastshRuntime, allTools, {
    mode: () => mode,
    globallyRegistered: () => globalNames,
  })
  return { host, discovery, globalNames }
}

async function runDiscovery(
  tool: ToolDefinition,
  args: Record<string, unknown>,
  exec: unknown,
): Promise<AnyOutcome> {
  const execute = tool.execute as unknown as (a: unknown, e: unknown) => Promise<AnyOutcome>
  return execute(args, exec)
}

function okData(outcome: AnyOutcome): DiscoveryData {
  if (outcome.ok !== true) throw new Error(`expected ok outcome, got ${JSON.stringify(outcome)}`)
  return outcome.data
}

function errorCode(outcome: AnyOutcome): string {
  if (outcome.ok !== false)
    throw new Error(`expected failed outcome, got ${JSON.stringify(outcome)}`)
  return outcome.error.code
}

describe('fastsh_discover 工具面', () => {
  it('分组与核心工具清单固定', () => {
    expect(CORE_TOOLS).toEqual([
      'fastsh_run',
      'fastsh_batch',
      'fastfs_read',
      'result_page',
      'fastsh_discover',
    ])
    expect(GROUP_NAMES).toEqual(['shell_session', 'fs_search', 'fs_write', 'result_full'])
    expect(TOOL_GROUPS.fs_write).toEqual(['fastfs_write', 'fastfs_edit', 'fastfs_patch'])
    expect(ON_DEMAND_TOOLS).toHaveLength(10)
  })

  it('eager 模式下请求任何目标都是 alreadyLoaded，且不创建 scope', async () => {
    const { host, discovery } = createSetup('eager')
    const outcome = await runDiscovery(
      discovery.tool,
      { targets: ['fs_search', 'fastsh_run'] },
      { agent: {} },
    )
    const data = okData(outcome)
    expect(data.mode).toBe('eager')
    expect(data.loaded).toEqual([])
    expect(data.alreadyLoaded).toEqual(['fastfs_grep', 'fastfs_glob', 'fastfs_stat', 'fastsh_run'])
    expect(host.scopes).toHaveLength(0)
  })

  it('只请求已全局注册的核心工具时不需要 agent', async () => {
    const { host, discovery } = createSetup()
    const outcome = await runDiscovery(
      discovery.tool,
      { targets: ['fastsh_run', 'fastfs_read'] },
      {},
    )
    const data = okData(outcome)
    expect(data.mode).toBe('on-demand')
    expect(data.loaded).toEqual([])
    expect(data.alreadyLoaded).toEqual(['fastsh_run', 'fastfs_read'])
    expect(host.scopes).toHaveLength(0)
  })

  it('catalog 与分组信息完整', async () => {
    const { discovery } = createSetup()
    const data = okData(await runDiscovery(discovery.tool, { targets: ['fastsh_run'] }, {}))
    expect(data.tools.sort()).toEqual([...ALL_NAMES].sort())
    expect(data.groups.map((group) => group.name)).toEqual([...GROUP_NAMES])
    expect(data.groups.find((group) => group.name === 'shell_session')?.tools).toEqual([
      'fastsh_session',
    ])
  })
})

describe('按需加载', () => {
  it('按组加载到 agent scope 并回报 loaded', async () => {
    const { host, discovery } = createSetup()
    const agent = { id: 'agent-1' }
    const data = okData(await runDiscovery(discovery.tool, { targets: ['fs_search'] }, { agent }))
    expect(data.loaded).toEqual(['fastfs_grep', 'fastfs_glob', 'fastfs_stat'])
    expect(data.alreadyLoaded).toEqual([])
    expect(host.scopes).toHaveLength(1)
    expect(host.scopes[0].registered).toEqual(['fastfs_grep', 'fastfs_glob', 'fastfs_stat'])
    expect(discovery.loadedFor(agent)).toEqual(['fastfs_grep', 'fastfs_glob', 'fastfs_stat'])
  })

  it('重复请求同一组：已加载的归入 alreadyLoaded，不重复注册也不新建 scope', async () => {
    const { host, discovery } = createSetup()
    const agent = { id: 'agent-1' }
    await runDiscovery(discovery.tool, { targets: ['fs_write'] }, { agent })
    const second = okData(
      await runDiscovery(discovery.tool, { targets: ['fs_write', 'fastfs_write'] }, { agent }),
    )
    expect(second.loaded).toEqual([])
    expect(second.alreadyLoaded).toEqual(['fastfs_write', 'fastfs_edit', 'fastfs_patch'])
    expect(host.scopes).toHaveLength(1)
    expect(host.scopes[0].registered).toEqual(['fastfs_write', 'fastfs_edit', 'fastfs_patch'])
  })

  it('支持混合组名与单个工具名，并去重', async () => {
    const { discovery } = createSetup()
    const agent = { id: 'agent-2' }
    const data = okData(
      await runDiscovery(
        discovery.tool,
        { targets: ['fastfs_grep', 'result_full', 'fastfs_grep', 'fastsh_run'] },
        { agent },
      ),
    )
    expect(data.loaded).toEqual(['fastfs_grep', 'result_put', 'result_get', 'result_release'])
    expect(data.alreadyLoaded).toEqual(['fastsh_run'])
  })

  it('不同 agent 拥有独立 scope，互不影响', async () => {
    const { host, discovery } = createSetup()
    const a = { id: 'a' }
    const b = { id: 'b' }
    await runDiscovery(discovery.tool, { targets: ['shell_session'] }, { agent: a })
    expect(discovery.loadedFor(a)).toEqual(['fastsh_session'])
    expect(discovery.loadedFor(b)).toEqual([])
    const data = okData(
      await runDiscovery(discovery.tool, { targets: ['shell_session'] }, { agent: b }),
    )
    expect(data.loaded).toEqual(['fastsh_session'])
    expect(host.scopes).toHaveLength(2)
  })

  it('disposeAgent 释放该 agent 的 scope，之后可重新加载', async () => {
    const { host, discovery } = createSetup()
    const agent = { id: 'agent-3' }
    await runDiscovery(discovery.tool, { targets: ['fs_search'] }, { agent })
    expect(host.scopes[0].disposed).toBe(false)
    discovery.disposeAgent(agent)
    expect(host.scopes[0].disposed).toBe(true)
    expect(discovery.loadedFor(agent)).toEqual([])
    // 未知 agent 调用是安全的 no-op
    discovery.disposeAgent({ id: 'unknown' })
    const data = okData(await runDiscovery(discovery.tool, { targets: ['fs_search'] }, { agent }))
    expect(data.loaded).toEqual(['fastfs_grep', 'fastfs_glob', 'fastfs_stat'])
    expect(host.scopes).toHaveLength(2)
  })

  it('disposeAll 释放所有 agent 的 scope 并清空记录', async () => {
    const { host, discovery } = createSetup()
    const a = { id: 'a' }
    const b = { id: 'b' }
    await runDiscovery(discovery.tool, { targets: ['shell_session'] }, { agent: a })
    await runDiscovery(discovery.tool, { targets: ['fs_search'] }, { agent: b })
    discovery.disposeAll()
    expect(host.scopes.map((scope) => scope.disposed)).toEqual([true, true])
    expect(discovery.loadedFor(a)).toEqual([])
    expect(discovery.loadedFor(b)).toEqual([])
  })
})

describe('参数校验与错误', () => {
  it('未知目标返回 E_INVALID_ARGS 并附带可选目标列表', async () => {
    const { host, discovery } = createSetup()
    const outcome = await runDiscovery(discovery.tool, { targets: ['nope'] }, { agent: {} })
    expect(errorCode(outcome)).toBe('E_INVALID_ARGS')
    if (outcome.ok === false) {
      const details = outcome.error.details as { targets?: string[] }
      expect(details.targets).toContain('fs_write')
      expect(details.targets).toContain('fastsh_run')
      expect(outcome.error.message).toContain('nope')
    }
    expect(host.scopes).toHaveLength(0)
  })

  it('空 targets 返回 E_INVALID_ARGS', async () => {
    const { discovery } = createSetup()
    expect(errorCode(await runDiscovery(discovery.tool, { targets: [] }, { agent: {} }))).toBe(
      'E_INVALID_ARGS',
    )
    expect(errorCode(await runDiscovery(discovery.tool, { targets: [''] }, { agent: {} }))).toBe(
      'E_INVALID_ARGS',
    )
  })

  it('需要加载按需工具但缺少 agent 时返回 E_INVALID_ARGS', async () => {
    const { host, discovery } = createSetup()
    const outcome = await runDiscovery(discovery.tool, { targets: ['fs_search'] }, {})
    expect(errorCode(outcome)).toBe('E_INVALID_ARGS')
    expect(host.scopes).toHaveLength(0)
  })

  it('scope 注册抛错时返回 E_INTERNAL', async () => {
    const host = createFakeHostCtx()
    const raw = host.ctx as unknown as { plugin: () => unknown }
    raw.plugin = () => ({
      ctx: {
        extend: () => ({
          tools: {
            register: () => {
              throw new Error('boom')
            },
          },
        }),
      },
      dispose: () => {},
    })
    const discovery = createDiscovery(host.ctx, {} as FastshRuntime, createCatalog(), {
      mode: () => 'on-demand',
      globallyRegistered: () => new Set(CORE_TOOLS),
    })
    const outcome = await runDiscovery(discovery.tool, { targets: ['fs_search'] }, { agent: {} })
    expect(errorCode(outcome)).toBe('E_INTERNAL')
    if (outcome.ok === false) expect(outcome.error.message).toContain('fastfs_grep')
  })
})
