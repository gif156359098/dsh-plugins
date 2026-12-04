// @vitest-environment node
/**
 * 「新会话默认启用团队协作」的判据守卫：
 * 这些分支只要错一条，就会误改用户的会话（写成显式关闭、给子代理写、覆盖已有选择）
 * 或者让会话建不起来（监听器抛错）。全部按真实载荷形状驱动。
 */
import { describe, expect, it, vi } from 'vitest'
import {
  applyDefaultTeam,
  type DefaultTeamDeps,
  type TeamServiceLike,
} from '../src/default-team.js'

/** 造一个 agent 载荷（只带本模块会读的会话头字段）。 */
function agentWith(header: Record<string, unknown> | undefined) {
  return { session: { header } }
}

/** 造依赖：默认开关打开、服务可用、警告记进数组。 */
function deps(
  options: {
    enabled?: boolean
    teams?: TeamServiceLike | undefined
    isEnabled?: boolean
  } = {},
) {
  const warnings: unknown[][] = []
  // 显式给签名：裸 vi.fn(async () => {}) 推断成零参签名，mock.calls[i] 取不到第 2、3 个实参。
  const setEnabled = vi.fn<TeamServiceLike['setEnabled']>(async () => {})
  const service: TeamServiceLike = options.teams ?? {
    isEnabled: () => options.isEnabled ?? false,
    setEnabled,
  }
  const value: DefaultTeamDeps = {
    enabled: () => options.enabled ?? true,
    teams: () => service,
    warn: (...args) => warnings.push(args),
  }
  return { value, setEnabled, warnings }
}

describe('applyDefaultTeam', () => {
  it('开关关闭时什么都不做（不写显式 false）', async () => {
    const { value, setEnabled } = deps({ enabled: false })
    await applyDefaultTeam(value, { agent: agentWith({}), source: 'startup' })
    expect(setEnabled).not.toHaveBeenCalled()
  })

  it('非 startup 来源（resume / clear / compact）不动作', async () => {
    for (const source of ['resume', 'clear', 'compact']) {
      const { value, setEnabled } = deps()
      await applyDefaultTeam(value, { agent: agentWith({}), source })
      expect(setEnabled, source).not.toHaveBeenCalled()
    }
  })

  it('拿不到会话头时不动作（判不出来就不猜）', async () => {
    const { value, setEnabled } = deps()
    await applyDefaultTeam(value, { agent: agentWith(undefined), source: 'startup' })
    await applyDefaultTeam(value, { agent: {}, source: 'startup' })
    await applyDefaultTeam(value, { source: 'startup' })
    expect(setEnabled).not.toHaveBeenCalled()
  })

  it('子代理会话不动作（否则官方判 TEAM_LEAD_REQUIRED）', async () => {
    const { value, setEnabled } = deps()
    await applyDefaultTeam(value, { agent: agentWith({ origin: 'subagent' }), source: 'startup' })
    expect(setEnabled).not.toHaveBeenCalled()
  })

  it('seeded 会话不动作（继承的前缀里可能已有 team/mode）', async () => {
    const { value, setEnabled } = deps()
    await applyDefaultTeam(value, { agent: agentWith({ isSeeded: true }), source: 'startup' })
    expect(setEnabled).not.toHaveBeenCalled()
  })

  it('官方服务缺失时静默跳过', async () => {
    const warnings: unknown[][] = []
    const value: DefaultTeamDeps = {
      enabled: () => true,
      teams: () => undefined,
      warn: (...args) => warnings.push(args),
    }
    await applyDefaultTeam(value, { agent: agentWith({}), source: 'startup' })
    expect(warnings).toEqual([])
  })

  it('新根会话：开启团队协作并透传 signal', async () => {
    const { value, setEnabled } = deps()
    const controller = new AbortController()
    await applyDefaultTeam(value, {
      agent: agentWith({ isSeeded: false }),
      source: 'startup',
      signal: controller.signal,
    })
    expect(setEnabled).toHaveBeenCalledTimes(1)
    const call = setEnabled.mock.calls[0]
    expect(call[1]).toBe(true)
    expect(call[2]).toBe(controller.signal)
  })

  it('已经是开启状态时不重复写入（省一次 flush）', async () => {
    const { value, setEnabled } = deps({ isEnabled: true })
    await applyDefaultTeam(value, { agent: agentWith({}), source: 'startup' })
    expect(setEnabled).not.toHaveBeenCalled()
  })

  it('服务抛错只记警告，不向上冒泡（否则会话建不起来）', async () => {
    const warnings: unknown[][] = []
    const boom = new Error('nope')
    const value: DefaultTeamDeps = {
      enabled: () => true,
      teams: () => ({
        setEnabled: async () => {
          throw boom
        },
      }),
      warn: (...args) => warnings.push(args),
    }
    await expect(
      applyDefaultTeam(value, { agent: agentWith({}), source: 'startup' }),
    ).resolves.toBeUndefined()
    expect(warnings).toHaveLength(1)
    expect(warnings[0][1]).toBe(boom)
  })
})
