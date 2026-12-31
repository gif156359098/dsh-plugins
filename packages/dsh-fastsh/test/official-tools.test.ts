// @vitest-environment node
import { describe, expect, it } from 'vitest'
import type { ResolvedSettings } from '../src/config.js'
import {
  createOfficialToolOverrides,
  OFFICIAL_GUIDANCE_REWRITES,
  OFFICIAL_TOOL_NAMES,
  OFFICIAL_TOOL_REPLACEMENTS,
  rewriteOfficialGuidance,
  type PromptSectionLike,
} from '../src/official-tools.js'

const FASTSH_TOOLS = [
  'fastsh_run',
  'fastsh_batch',
  'fastfs_read',
  'fastfs_write',
  'fastfs_edit',
  'fastfs_patch',
  'fastfs_grep',
  'fastfs_glob',
]

interface TestEvent {
  name: string
  listener: (...args: unknown[]) => unknown
  options: unknown
}

interface TestHostOptions {
  visible?: readonly string[]
  ptc?: boolean
}

function createTestHost(options: TestHostOptions = {}) {
  const events: TestEvent[] = []
  const visible = new Set(options.visible ?? FASTSH_TOOLS)
  const ptc = options.ptc ?? true
  const tools = {
    getRegistration(name: string) {
      return visible.has(name) ? { name } : undefined
    },
    get(name: string) {
      if (name === 'run_code') return ptc ? { name } : undefined
      return visible.has(name) ? { name } : undefined
    },
  }
  const ctx = {
    tools,
    get(name: string) {
      if (name === 'agents') return { list: () => [] }
      return undefined
    },
    on(name: string, listener: (...args: unknown[]) => unknown, opts?: unknown) {
      events.push({ name, listener, options: opts })
      return () => {}
    },
  }
  const listener = (name: string): ((...args: unknown[]) => unknown) => {
    const event = events.find((entry) => entry.name === name)
    if (event === undefined) throw new Error(`missing listener: ${name}`)
    return event.listener
  }
  return { ctx, events, listener }
}

interface RestrictionRecord {
  deny: readonly string[]
  active: boolean
}

function createTestAgent() {
  const restrictions: RestrictionRecord[] = []
  const agent = {
    id: 'agent-1',
    ctx: {
      tools: {
        restrict(filter: { deny?: readonly string[] }) {
          const record: RestrictionRecord = { deny: filter.deny ?? [], active: true }
          restrictions.push(record)
          return () => {
            record.active = false
          }
        },
      },
    },
  }
  return {
    agent,
    restrictions,
    activeDeny: () => restrictions.filter((entry) => entry.active).flatMap((entry) => entry.deny),
  }
}

function settingsOf(replaceOfficialTools: boolean, preserveOfficialBash = false): ResolvedSettings {
  return {
    persistent: true,
    fastshPath: '',
    discoveryMode: 'eager',
    replaceOfficialTools,
    preserveOfficialBash,
    timeoutMs: 60000,
  }
}

describe('官方工具替换映射', () => {
  it('只覆盖 8 个官方同类工具，保留 read_image 与其它工具', () => {
    expect([...OFFICIAL_TOOL_NAMES].sort()).toEqual(
      ['apply_patch', 'bash', 'edit', 'glob', 'grep', 'pwsh', 'read', 'write'].sort(),
    )
    expect(Object.hasOwn(OFFICIAL_TOOL_REPLACEMENTS, 'read_image')).toBe(false)
    expect(OFFICIAL_TOOL_REPLACEMENTS.read).toEqual(['fastfs_read'])
    expect(OFFICIAL_TOOL_REPLACEMENTS.pwsh).toEqual(['fastsh_run', 'fastsh_batch'])
    expect(OFFICIAL_TOOL_REPLACEMENTS.write).toEqual(['fastfs_write'])
    for (const name of OFFICIAL_TOOL_NAMES) {
      expect(OFFICIAL_GUIDANCE_REWRITES[name]).toMatch(/fast/i)
    }
    expect(OFFICIAL_GUIDANCE_REWRITES.read).toContain('startLine, endLine, and maxLines')
    expect(OFFICIAL_GUIDANCE_REWRITES.read).not.toMatch(/\boffset\b|\blimit\b/)
  })
})

describe('rewriteOfficialGuidance', () => {
  it('只改写被替换且文本非空的 tool:<name> section，保留其它 section', () => {
    const sections: PromptSectionLike[] = [
      { name: 'tool:read', text: 'Use the read tool.', order: 1100 },
      { name: 'tool:glob', text: '   ', order: 1400 },
      { name: 'tool:pwsh', text: 'Use pwsh.', order: 1010 },
      { name: 'tool:fastsh_run', text: 'Prefer fastsh_run.', order: 1000 },
      { name: 'other', text: 'Use the read tool.', order: 1 },
    ]
    const out = rewriteOfficialGuidance(sections, new Set(['read', 'pwsh', 'glob']))
    expect(out[0].text).toBe(OFFICIAL_GUIDANCE_REWRITES.read)
    expect(out[1].text).toBe('   ')
    expect(out[2].text).toBe(OFFICIAL_GUIDANCE_REWRITES.pwsh)
    expect(out[3]).toBe(sections[3])
    expect(out[4]).toBe(sections[4])
    expect(rewriteOfficialGuidance(sections, new Set())).toBe(sections)
  })
})

describe('createOfficialToolOverrides 工具隐藏', () => {
  it('开关开启 + PTC + 健康 + 替代工具可见时隐藏 8 个官方工具；关闭/故障/销毁时自动恢复', async () => {
    let settings = settingsOf(true)
    let healthy = true
    const host = createTestHost()
    const { agent, restrictions, activeDeny } = createTestAgent()
    const controller = createOfficialToolOverrides(
      host.ctx as never,
      { isHealthy: async () => healthy },
      () => settings,
    )
    const preStep = host.listener('agent/pre-step')

    await expect(preStep({ agent }, async () => 'next')).resolves.toBe('next')
    expect(activeDeny().sort()).toEqual([...OFFICIAL_TOOL_NAMES].sort())
    expect([...controller.isMasked(agent)].sort()).toEqual([...OFFICIAL_TOOL_NAMES].sort())

    // 再次同步且状态未变时不会重复叠加 restriction。
    await preStep({ agent }, async () => 'next')
    expect(restrictions.filter((entry) => entry.active)).toHaveLength(1)

    // 关闭开关：解除隐藏，官方工具恢复。
    settings = settingsOf(false)
    await preStep({ agent }, async () => 'next')
    expect(activeDeny()).toEqual([])
    expect(controller.isMasked(agent)).toEqual([])

    // 重新开启后 FastSH 不健康：不隐藏。
    settings = settingsOf(true)
    healthy = false
    await preStep({ agent }, async () => 'next')
    expect(activeDeny()).toEqual([])

    // 健康恢复后再次隐藏；卸载时解除。
    healthy = true
    await preStep({ agent }, async () => 'next')
    expect(activeDeny().sort()).toEqual([...OFFICIAL_TOOL_NAMES].sort())
    controller.dispose()
    expect(activeDeny()).toEqual([])
  })

  it('preserveOfficialBash 开启时保留官方 bash，其余工具仍替换', async () => {
    const host = createTestHost()
    const { agent, activeDeny } = createTestAgent()
    const controller = createOfficialToolOverrides(
      host.ctx as never,
      { isHealthy: async () => true },
      () => settingsOf(true, true),
    )
    await host.listener('agent/pre-step')({ agent }, async () => 'next')
    expect(activeDeny().sort()).toEqual(
      [...OFFICIAL_TOOL_NAMES].filter((name) => name !== 'bash').sort(),
    )
    expect(controller.isMasked(agent)).not.toContain('bash')
    controller.dispose()
  })

  it('只隐藏有可见 FastSH 替代工具的官方工具（on-demand 仅核心工具可见时）', async () => {
    const host = createTestHost({ visible: ['fastsh_run', 'fastsh_batch', 'fastfs_read'] })
    const { agent, activeDeny } = createTestAgent()
    const controller = createOfficialToolOverrides(
      host.ctx as never,
      { isHealthy: async () => true },
      () => settingsOf(true),
    )
    await host.listener('agent/pre-step')({ agent }, async () => 'next')
    expect(activeDeny().sort()).toEqual(['bash', 'pwsh', 'read'])
    controller.dispose()
  })

  it('非 PTC（native）agent 不隐藏官方工具', async () => {
    const host = createTestHost({ ptc: false })
    const { agent, activeDeny } = createTestAgent()
    const controller = createOfficialToolOverrides(
      host.ctx as never,
      { isHealthy: async () => true },
      () => settingsOf(true),
    )
    await host.listener('agent/pre-step')({ agent }, async () => 'next')
    expect(activeDeny()).toEqual([])
    controller.dispose()
  })

  it('restrict 抛错时 fail-open，不阻断 agent 步骤', async () => {
    const host = createTestHost()
    const agent = {
      id: 'broken',
      ctx: {
        tools: {
          restrict() {
            throw new Error('restrict failed')
          },
        },
      },
    }
    const controller = createOfficialToolOverrides(
      host.ctx as never,
      { isHealthy: async () => true },
      () => settingsOf(true),
    )
    await expect(host.listener('agent/pre-step')({ agent }, async () => 'ok')).resolves.toBe('ok')
    expect(controller.isMasked(agent)).toEqual([])
    controller.dispose()
  })

  it('agent 销毁时解除隐藏并清理状态', async () => {
    const host = createTestHost()
    const { agent, activeDeny } = createTestAgent()
    const controller = createOfficialToolOverrides(
      host.ctx as never,
      { isHealthy: async () => true },
      () => settingsOf(true),
    )
    await controller.sync(agent)
    expect(activeDeny().length).toBe(8)
    controller.handleDisposed(agent)
    expect(activeDeny()).toEqual([])
    expect(controller.isMasked(agent)).toEqual([])
    controller.dispose()
  })

  it('监听 agent/created、agent/pre-step、system-prompt/assemble 且为 global', () => {
    const host = createTestHost()
    const controller = createOfficialToolOverrides(
      host.ctx as never,
      { isHealthy: async () => true },
      () => settingsOf(false),
    )
    for (const name of ['agent/created', 'agent/pre-step', 'system-prompt/assemble']) {
      const event = host.events.find((entry) => entry.name === name)
      expect(event, name).toBeDefined()
      expect(event?.options).toEqual({ global: true })
    }
    controller.dispose()
  })
})

describe('createOfficialToolOverrides 提示词改写', () => {
  it('preserveOfficialBash 开启时保留 bash guidance，其它被替换工具仍改写', async () => {
    const host = createTestHost()
    const { agent } = createTestAgent()
    const controller = createOfficialToolOverrides(
      host.ctx as never,
      { isHealthy: async () => true },
      () => settingsOf(true, true),
    )
    const assemble = host.listener('system-prompt/assemble')
    const assembly = {
      sections: [
        { name: 'tool:bash', text: 'Use bash.', order: 1009 },
        { name: 'tool:pwsh', text: 'Use pwsh.', order: 1010 },
        { name: 'tool:read', text: 'Use read.', order: 1100 },
      ],
      contexts: [],
      variables: {},
    }
    const out = (await assemble(assembly, { agent }, async () => assembly)) as typeof assembly
    expect(out.sections[0].text).toBe('Use bash.')
    expect(out.sections[1].text).toBe(OFFICIAL_GUIDANCE_REWRITES.pwsh)
    expect(out.sections[2].text).toBe(OFFICIAL_GUIDANCE_REWRITES.read)
    controller.dispose()
  })

  it('开关开启 + PTC + 健康时在内存中改写官方 guidance；关闭/非 PTC/不健康时保持原文', async () => {
    let settings = settingsOf(true)
    let healthy = true
    const host = createTestHost()
    const { agent } = createTestAgent()
    const controller = createOfficialToolOverrides(
      host.ctx as never,
      { isHealthy: async () => healthy },
      () => settings,
    )
    const assemble = host.listener('system-prompt/assemble')
    const assembly = {
      sections: [
        { name: 'tool:read', text: 'Use the read tool — not shell commands.', order: 1100 },
        { name: 'tool:glob', text: '', order: 1400 },
        { name: 'tool:fastsh_run', text: 'Prefer fastsh_run.', order: 1000 },
      ],
      contexts: [],
      variables: {},
    }
    const call = async () =>
      (await assemble(assembly, { agent }, async () => assembly)) as typeof assembly

    const rewritten = await call()
    expect(rewritten.sections[0].text).toBe(OFFICIAL_GUIDANCE_REWRITES.read)
    expect(rewritten.sections[1].text).toBe('')
    expect(rewritten.sections[2].text).toBe('Prefer fastsh_run.')
    // 原 assembly 不被就地修改
    expect(assembly.sections[0].text).toBe('Use the read tool — not shell commands.')

    settings = settingsOf(false)
    const unchanged = await call()
    expect(unchanged.sections[0].text).toBe('Use the read tool — not shell commands.')

    settings = settingsOf(true)
    healthy = false
    const unhealthy = await call()
    expect(unhealthy.sections[0].text).toBe('Use the read tool — not shell commands.')
    controller.dispose()

    // 非 PTC 不触发改写
    const nativeHost = createTestHost({ ptc: false })
    const nativeController = createOfficialToolOverrides(
      nativeHost.ctx as never,
      { isHealthy: async () => true },
      () => settingsOf(true),
    )
    const nativeAssemble = nativeHost.listener('system-prompt/assemble')
    const nativeOut = (await nativeAssemble(
      assembly,
      { agent },
      async () => assembly,
    )) as typeof assembly
    expect(nativeOut.sections[0].text).toBe('Use the read tool — not shell commands.')
    nativeController.dispose()
  })
})
