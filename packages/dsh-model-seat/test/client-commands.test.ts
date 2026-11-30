import { describe, expect, it } from 'vitest'
import type { ModelSelection } from '@deepseek-ai/dsh-api-session-controller/types'
import type { ModelDirectoryState } from '@deepseek-ai/dsh-client-ui-model-selection/client'
import type { SessionId } from '@deepseek-ai/dsh-session/types'
import {
  CAPABILITIES,
  installCommandFallbacks,
  matchesCapability,
  teamEnabledOf,
  type CommandContributionLike,
  type CommandDeps,
  type CommandDescriptorLike,
  type CommandUiLike,
  type CommandUiSpecLike,
} from '../src/client/commands.js'

const SESSION = 'session-1' as SessionId

/** 让 available 里发起的目录探测跑完。 */
const flush = async (): Promise<void> => {
  await new Promise((resolve) => setTimeout(resolve, 0))
}

/** 一条可弹窗 / 可执行的命令 UI。 */
type PopupUi = Extract<CommandUiSpecLike, { kind: 'popupSelect' }>
type ActionUi = Extract<CommandUiSpecLike, { kind: 'action' }>

interface HarnessOptions {
  /** 这些名字已被官方客户端贡献占用（register 抛 duplicate）。 */
  readonly taken?: readonly string[]
  /** 该会话的 host 命令目录（函数形式便于运行期变更）。 */
  readonly catalog?: () => readonly CommandDescriptorLike[]
  /** catalog 拉取失败。 */
  readonly catalogFails?: boolean
  readonly state?: ModelDirectoryState
  /** 会话列表（启动预热用）。 */
  readonly sessionIds?: readonly SessionId[]
  /** 子代理会话。 */
  readonly subagent?: boolean
  /** agentTeam 投影里的 enabled（undefined = 投影缺席）。 */
  readonly teamEnabled?: boolean
  /** 客户端没有团队协作远端面。 */
  readonly noAgentTeams?: boolean
}

interface Harness {
  readonly deps: CommandDeps
  readonly contributions: CommandContributionLike[]
  readonly selections: ModelSelection[]
  readonly teamCalls: boolean[]
  readonly warnings: string[]
  readonly changeListeners: Array<() => void>
  readonly sessionChangeListeners: Array<() => void>
}

function harness(options: HarnessOptions = {}): Harness {
  const contributions: CommandContributionLike[] = []
  const selections: ModelSelection[] = []
  const teamCalls: boolean[] = []
  const warnings: string[] = []
  const changeListeners: Array<() => void> = []
  const sessionChangeListeners: Array<() => void> = []
  const taken = new Set(options.taken ?? [])
  const commandUi: CommandUiLike = {
    register(contribution) {
      if (taken.has(contribution.name)) {
        throw new Error('ui-commands: duplicate contribution for /' + contribution.name)
      }
      contributions.push(contribution)
      return () => undefined
    },
  }
  const state =
    options.state ??
    ({
      groups: [
        {
          id: 'p1',
          name: 'Provider One',
          models: [
            {
              id: 'm1',
              name: 'Model One',
              reasoning: {
                efforts: [
                  { id: 'low', name: 'Low' },
                  { id: 'high', name: 'High' },
                ],
                defaultEffort: 'low',
              },
            },
          ],
        },
      ],
      current: { provider: 'p1', model: 'm1', reasoningEffort: 'low' },
    } as unknown as ModelDirectoryState)
  const deps: CommandDeps = {
    commandUi,
    t: (key, params) => (params === undefined ? key : key + JSON.stringify(params)),
    directories: {
      directoryFor: () => ({
        store: { getSnapshot: () => state },
        load: async () => undefined,
        select: async (selection) => {
          selections.push(selection)
          return { ok: true }
        },
      }),
    },
    sessions: {
      subagentAddress: () => (options.subagent === true ? 'subagent-1' : undefined),
      binding: () =>
        options.teamEnabled === undefined
          ? undefined
          : { session: { projections: { get: () => ({ enabled: options.teamEnabled }) } } },
    },
    catalog: options.catalogFails
      ? {
          list: async () => ({
            ok: false as const,
            error: { code: 'catalog/failed', message: 'boom' },
          }),
        }
      : {
          list: async () => ({ ok: true as const, value: (options.catalog ?? (() => []))() }),
        },
    agentTeams:
      options.noAgentTeams === true
        ? undefined
        : () => ({
            setEnabled: async (_sessionId, enabled) => {
              teamCalls.push(enabled)
              return { ok: true }
            },
          }),
    onCommandsChange: (listener) => {
      changeListeners.push(listener)
    },
    sessionIds: () => options.sessionIds ?? [],
    onSessionsChange: (listener) => {
      sessionChangeListeners.push(listener)
    },
    logger: { warn: (message) => warnings.push(message) },
  }
  return {
    deps,
    contributions,
    selections,
    teamCalls,
    warnings,
    changeListeners,
    sessionChangeListeners,
  }
}

/** 取一条已注册的贡献。 */
function contributionOf(h: Harness, name: string): CommandContributionLike {
  const contribution = h.contributions.find((candidate) => candidate.name === name)
  if (contribution === undefined) throw new Error('/' + name + ' is not registered')
  return contribution
}

/**
 * 判定一次可用性：第一次调用负责发起异步目录探测（此时按 pending 返回 false），
 * 等探测落定后再问一次，得到的才是这条命令在该会话里的真实可用性。
 */
async function usable(h: Harness, name: string): Promise<boolean> {
  const contribution = contributionOf(h, name)
  contribution.available({ sessionId: SESSION })
  await flush()
  return contribution.available({ sessionId: SESSION })
}

describe('注册阶段检测', () => {
  it('官方客户端已提供 /model 时让位，其余两条补上（带图标与本地化文案）', async () => {
    const h = harness()
    const installed = await installCommandFallbacks(h.deps)
    expect(installed.map((entry) => entry.outcome)).toEqual(['taken', 'registered', 'registered'])
    expect(h.contributions.map((entry) => entry.name)).toEqual(['effort', 'team'])
    for (const contribution of h.contributions) {
      expect(contribution.icon).toBeTypeOf('function')
      expect(contribution.label?.()).toContain('command.')
      expect(contribution.description?.()).toContain('command.')
    }
  })

  it('官方客户端贡献已占用同名命令时让位（register 抛 duplicate）', async () => {
    const h = harness({ taken: ['effort'] })
    const installed = await installCommandFallbacks(h.deps)
    expect(h.contributions.map((entry) => entry.name)).toEqual(['team'])
    expect(installed.find((entry) => entry.id === 'effort')?.outcome).toBe('taken')
  })

  it('host 命令表里已有同功能命令时该命令不可用（其余不受牵连）', async () => {
    const h = harness({ catalog: () => [{ name: 'effort', description: '官方推理等级' }] })
    await installCommandFallbacks(h.deps)
    expect(await usable(h, 'effort')).toBe(false)
    expect(await usable(h, 'team')).toBe(true)
  })

  it('host 命令换了名字但定义标识仍是同功能包名 → 仍然让位', async () => {
    const h = harness({
      catalog: () => [
        { name: 'tune', description: '官方', definitionId: '@deepseek-ai/dsh-command-effort' },
      ],
    })
    await installCommandFallbacks(h.deps)
    expect(await usable(h, 'effort')).toBe(false)
  })

  it('目录拉取失败时照常可用（会话正忙不该让命令缺席）', async () => {
    const h = harness({ catalogFails: true })
    await installCommandFallbacks(h.deps)
    for (const command of ['effort', 'team']) {
      expect(await usable(h, command)).toBe(true)
    }
  })

  it('判定还没就绪时也先照常可用（避免第一次打开菜单看不到命令）', async () => {
    const h = harness()
    await installCommandFallbacks(h.deps)
    const contribution = contributionOf(h, 'effort')
    // 不等待目录拉取落定，直接问一次 —— 首开菜单就应该是 true。
    expect(contribution.available({ sessionId: SESSION })).toBe(true)
  })

  it('子代理会话不可用', async () => {
    const h = harness({ subagent: true })
    await installCommandFallbacks(h.deps)
    for (const command of ['effort', 'team']) {
      expect(await usable(h, command)).toBe(false)
    }
  })

  it('没有团队协作远端面时 /team 不可用', async () => {
    const h = harness({ noAgentTeams: true })
    await installCommandFallbacks(h.deps)
    expect(await usable(h, 'team')).toBe(false)
    expect(await usable(h, 'effort')).toBe(true)
  })

  it('官方运行期补齐 host 命令：变更事件后重新判定并让位', async () => {
    let descriptors: CommandDescriptorLike[] = []
    const h = harness({ catalog: () => descriptors })
    await installCommandFallbacks(h.deps)
    expect(await usable(h, 'effort')).toBe(true)
    descriptors = [{ name: 'effort', description: '官方后来补上' }]
    for (const listener of h.changeListeners) listener()
    expect(await usable(h, 'effort')).toBe(false)
  })

  it('启动时按会话列表预热：第一次打开菜单就能用，不必等第二轮候选合成', async () => {
    const h = harness({ sessionIds: [SESSION] })
    await installCommandFallbacks(h.deps)
    const contribution = contributionOf(h, 'effort')
    expect(contribution.available({ sessionId: SESSION })).toBe(true)
  })

  it('只装指定能力（按组安装）', async () => {
    const h = harness()
    await installCommandFallbacks(h.deps, { caps: ['team'] })
    expect(h.contributions.map((entry) => entry.name)).toEqual(['team'])
  })
})

describe('/effort 命令', () => {
  it('弹窗列出当前模型的推理等级，并高亮当前档', async () => {
    const h = harness()
    await installCommandFallbacks(h.deps, { caps: ['effort'] })
    const ui = contributionOf(h, 'effort').ui as PopupUi
    const options = await ui.options({ sessionId: SESSION }, new AbortController().signal)
    expect(options.map((option) => option.id)).toEqual(['low', 'high'])
    expect(options[0]?.active).toBe(true)
    expect(options[1]?.badge).toBeUndefined()
  })

  it('选中后写入会话目录（与座位、官方 /model 同一份状态）', async () => {
    const h = harness()
    await installCommandFallbacks(h.deps, { caps: ['effort'] })
    const ui = contributionOf(h, 'effort').ui as PopupUi
    await ui.onSelect({ id: 'high', label: 'High' }, { sessionId: SESSION })
    expect(h.selections).toEqual([{ provider: 'p1', model: 'm1', reasoningEffort: 'high' }])
  })

  it('当前模型没有等级时给空列表（弹窗显示空态文案）', async () => {
    const state = {
      groups: [{ id: 'p1', name: 'P', models: [{ id: 'm1', name: 'M1' }] }],
      current: { provider: 'p1', model: 'm1' },
    } as unknown as ModelDirectoryState
    const h = harness({ state })
    await installCommandFallbacks(h.deps, { caps: ['effort'] })
    const ui = contributionOf(h, 'effort').ui as PopupUi
    expect(await ui.options({ sessionId: SESSION }, new AbortController().signal)).toEqual([])
    expect(ui.searchLabels?.().empty).toBe('command.effort.empty')
  })
})

describe('/team 命令', () => {
  it('无参切换：当前开着就关、关着就开', async () => {
    const on = harness({ teamEnabled: true })
    await installCommandFallbacks(on.deps, { caps: ['team'] })
    ;(contributionOf(on, 'team').ui as ActionUi).run({ sessionId: SESSION })
    await flush()
    expect(on.teamCalls).toEqual([false])

    const off = harness({ teamEnabled: false })
    await installCommandFallbacks(off.deps, { caps: ['team'] })
    ;(contributionOf(off, 'team').ui as ActionUi).run({ sessionId: SESSION })
    await flush()
    expect(off.teamCalls).toEqual([true])
  })

  it('读不到投影时不写入（不做猜测）', async () => {
    const h = harness({ teamEnabled: undefined })
    await installCommandFallbacks(h.deps, { caps: ['team'] })
    ;(contributionOf(h, 'team').ui as ActionUi).run({ sessionId: SESSION })
    await flush()
    expect(h.teamCalls).toEqual([])
  })
})

describe('识别规则', () => {
  const effort = CAPABILITIES.find((spec) => spec.id === 'effort')!

  it('命令名 / 别名 / 定义标识 / 标识模式四通道', async () => {
    expect(matchesCapability({ name: 'effort', description: '' }, effort)).toBe(true)
    expect(matchesCapability({ name: 'reasoning', description: '' }, effort)).toBe(true)
    expect(
      matchesCapability(
        { name: 'tune', description: '', definitionId: '@deepseek-ai/dsh-command-effort' },
        effort,
      ),
    ).toBe(true)
    expect(matchesCapability({ name: 'compact', description: '' }, effort)).toBe(false)
  })

  it('teamEnabledOf 从投影读当前值（get / faceOf 两条路径）', async () => {
    const viaGet = {
      subagentAddress: () => undefined,
      binding: () => ({ session: { projections: { get: () => ({ enabled: true }) } } }),
    }
    expect(teamEnabledOf(viaGet, SESSION)).toBe(true)
    const viaFace = {
      subagentAddress: () => undefined,
      binding: () => ({
        session: { projections: { faceOf: () => ({ getSnapshot: () => ({ enabled: false }) }) } },
      }),
    }
    expect(teamEnabledOf(viaFace, SESSION)).toBe(false)
    const absent = {
      subagentAddress: () => undefined,
      binding: () => ({ session: { projections: { get: () => undefined } } }),
    }
    expect(teamEnabledOf(absent, SESSION)).toBeUndefined()
  })
})
