// @vitest-environment node
import { describe, expect, it } from 'vitest'
import { Config, type FastshConfig } from '../src/config.js'
import { apply, inject, name } from '../src/index.js'
import { CORE_TOOLS, ON_DEMAND_TOOLS } from '../src/tools/discovery.js'
import { createFakeHostCtx } from './helpers/fake-ctx.js'

const field = <T>(value: T) => ({ get: () => value }) as never

function configOf(
  overrides: {
    persistent?: boolean
    discoveryMode?: string
    replaceOfficialTools?: boolean
    preserveOfficialBash?: boolean
    timeoutMs?: number
    fastshPath?: string
  } = {},
): FastshConfig {
  return {
    persistent: field(overrides.persistent ?? true),
    fastshPath: field(overrides.fastshPath ?? ''),
    discoveryMode: field(overrides.discoveryMode ?? 'eager'),
    replaceOfficialTools: field(overrides.replaceOfficialTools ?? false),
    preserveOfficialBash: field(overrides.preserveOfficialBash ?? false),
    timeoutMs: field(overrides.timeoutMs ?? 60000),
  }
}

describe('host 入口', () => {
  it('具名导出 name / inject / Config / apply', () => {
    expect(name).toBe('dsh-fastsh')
    expect(inject).toEqual(['tools'])
    expect(typeof apply).toBe('function')
    expect(Config).toBeDefined()
  })

  it('默认 eager：启动时全局注册全部工具', () => {
    const host = createFakeHostCtx()
    apply(host.ctx, configOf())
    const expected = [...CORE_TOOLS, ...ON_DEMAND_TOOLS].sort()
    expect([...host.global.keys()].sort()).toEqual(expected)
    expect(host.global.size).toBe(15)
    host.dispose()
  })

  it('on-demand：只全局注册 5 个核心工具', () => {
    const host = createFakeHostCtx()
    apply(host.ctx, configOf({ discoveryMode: 'on-demand' }))
    expect([...host.global.keys()].sort()).toEqual([...CORE_TOOLS].sort())
    expect(host.global.size).toBe(5)
    for (const name of ON_DEMAND_TOOLS) expect(host.global.has(name)).toBe(false)
    host.dispose()
  })

  it('每个工具注册都挂在 ctx.effect 上，卸载时全部注销', () => {
    const host = createFakeHostCtx()
    apply(host.ctx, configOf())
    // 15 个工具注册 effect + 1 个 runtime 清理 effect
    expect(host.effects).toBe(16)
    host.dispose()
    expect(host.global.size).toBe(0)
  })

  it('订阅 agent/disposed（global）并在 agent 销毁时释放其按需 scope', async () => {
    const host = createFakeHostCtx()
    apply(host.ctx, configOf({ discoveryMode: 'on-demand' }))
    const subscription = host.events.find((event) => event.name === 'agent/disposed')
    expect(subscription).toBeDefined()
    expect(subscription?.options).toEqual({ global: true })

    const discover = host.global.get('fastsh_discover')
    expect(discover).toBeDefined()
    const agent = { id: 'agent-x' }
    const execute = discover!.execute as unknown as (
      a: unknown,
      e: unknown,
    ) => Promise<{ ok: boolean }>
    const outcome = await execute({ targets: ['fs_write'] }, { agent })
    expect(outcome.ok).toBe(true)
    expect(host.scopes).toHaveLength(1)
    expect(host.scopes[0].registered).toEqual(['fastfs_write', 'fastfs_edit', 'fastfs_patch'])

    // 载荷缺少 agent 时不抛错
    expect(() => subscription!.listener(undefined)).not.toThrow()
    expect(() => subscription!.listener({ agent: 'not-an-object' })).not.toThrow()
    subscription!.listener({ agent })
    expect(host.scopes[0].disposed).toBe(true)
    host.dispose()
  })

  it('插件卸载时同时释放按需 scope', async () => {
    const host = createFakeHostCtx()
    apply(host.ctx, configOf({ discoveryMode: 'on-demand' }))
    const discover = host.global.get('fastsh_discover')!
    const execute = discover.execute as unknown as (
      a: unknown,
      e: unknown,
    ) => Promise<{ ok: boolean }>
    await execute({ targets: ['fs_search'] }, { agent: { id: 'agent-y' } })
    expect(host.scopes[0].disposed).toBe(false)
    host.dispose()
    expect(host.scopes[0].disposed).toBe(true)
    expect(host.global.size).toBe(0)
  })
})
