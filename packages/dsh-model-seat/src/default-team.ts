/**
 * 「新会话默认启用团队协作」的决策与写入逻辑（纯逻辑，可脱离 cordis 单测）。
 *
 * 语义完全对齐官方 `dsh-agent-team` 的 `defaultEnabled`：只处理**新根会话**
 * （`agent/created` 且 `source === 'startup'`、非 subagent、非 fork 出的事件前缀），
 * 已有会话的保存选择一律不覆盖 —— 本插件只在真·新会话上补一个 `team/mode` 选择，
 * 之后用户在任何会话里手动开关都不受影响（官方投影会记住那次选择）。
 *
 * 三条安全约束：
 * - 判断不出（拿不到会话头）就不动作：宁可新会话保持关闭，也不误写别人的会话；
 * - 任何异常都在这里吞成一条警告：本函数挂在 cordis 的 **serial** `agent/created`
 *   监听器上，抛错会让官方 `agents.register()` 直接失败（会话建不起来）；
 * - 服务缺失（官方 agent-team 未装配）静默跳过，插件照常工作。
 */

/** 官方 `agent/created` 载荷里本模块用到的部分。 */
export interface AgentCreatedPayload {
  agent?: unknown
  source?: string
  signal?: AbortSignal
}

/** 官方 `TeamService` 里本模块用到的两个成员。 */
export interface TeamServiceLike {
  isEnabled?(agent: unknown): boolean
  setEnabled(agent: unknown, enabled: boolean, signal?: AbortSignal): Promise<void>
}

/** 决策所需的宿主能力（真身由 host 半注入，单测里用替身）。 */
export interface DefaultTeamDeps {
  /** 当前设置值（每次调用现读，volatile 字段保存后立即生效）。 */
  enabled(): boolean
  /** 官方 agent-team 服务；未装配时返回 undefined。 */
  teams(): TeamServiceLike | undefined
  /** 失败只记一条警告，不冒泡。 */
  warn(message: string, error: unknown): void
}

/** 会话头上本模块用到的字段。 */
interface SessionHeaderLike {
  origin?: string
  isSeeded?: boolean
}

/** 从 agent 上取会话头；结构不符时返回 undefined（＝判不出来，不动作）。 */
function readHeader(agent: unknown): SessionHeaderLike | undefined {
  const session = (agent as { session?: { header?: unknown } } | undefined)?.session
  const header = session?.header
  return header !== null && typeof header === 'object' ? (header as SessionHeaderLike) : undefined
}

/**
 * 按设置给新根会话补一条「开启团队协作」的选择。
 * @param deps - 宿主能力（设置值 / 官方服务 / 警告出口）
 * @param payload - 官方 `agent/created` 载荷
 * @returns 处理完成后 resolve；永不 reject
 */
export async function applyDefaultTeam(
  deps: DefaultTeamDeps,
  payload: AgentCreatedPayload,
): Promise<void> {
  // 开关关闭时**什么都不做**：官方行本身默认就是 false，不必写一条显式「关」
  // （写 disabled 会污染用户在会话里的手动开启）。
  if (!deps.enabled()) return
  // 只有新会话（announce 的 startup）才补默认值：resume / clear / compact 是
  // 已有会话的后续生命周期，它们的选择由投影记着。
  if (payload.source !== 'startup') return
  const header = readHeader(payload.agent)
  if (header === undefined) return
  // 子代理会话共用根会话的任务板，给它写 team/mode 会被官方判 TEAM_LEAD_REQUIRED。
  if (header.origin === 'subagent') return
  // seeded 会话继承了父会话的事件前缀，其中可能已有 team/mode 选择 ⇒ 不覆盖。
  // （新会话不可能有，所以这一条同时也兜住了「尊重已保存选择」。）
  if (header.isSeeded === true) return
  const teams = deps.teams()
  if (teams === undefined || typeof teams.setEnabled !== 'function') return
  try {
    // 官方服务自己也会判重；这里先探一次，避免多一次 flush。
    if (teams.isEnabled?.(payload.agent) === true) return
    await teams.setEnabled(payload.agent, true, payload.signal)
  } catch (error) {
    deps.warn('[dsh-model-seat] failed to enable Team mode for a new session', error)
  }
}
