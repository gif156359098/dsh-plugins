/**
 * 命令补齐（client 半）：模型 / 推理等级 / 团队协作三条斜杠命令。
 *
 * 为什么在客户端而不是 host：host 命令描述符 CommandDescriptor 只有
 * definitionId / name / description / input，**没有 icon 字段** —— 斜杠菜单里的图标是
 * 官方 dsh-client-ui-commands 的 presentation.ts 按第一方 definitionId 硬编码的 6 条
 * （goal/plan/feedback/compact/permission/export）。第三方 host 命令在菜单里永远没有
 * 图标；只有**客户端贡献**（ctx.commandUi.register，官方 /file、/model 同款）才能带
 * icon 与本地化 label。所以三条命令都走客户端贡献。
 *
 * 检测（注册阶段，按「功能」逐项判定，任一命中即让位）：
 *   1. 官方客户端贡献：register 同名会抛 duplicate contribution，捕获即跳过；
 *   2. 官方 host 命令：按会话拉 remote.commands.list，用命令名 / 定义标识 / 标识模式
 *      识别同功能命令 —— 客户端贡献与 host 命令同名会让官方候选合成直接抛错
 *      （ui-commands: contribution /x collides with a host command），整块菜单不可用；
 *   3. 检测没就绪 / 失败：该会话先不显示我们的命令（宁可缺，也绝不撞车）。
 *
 * 运行期官方后来补齐（commands/change）→ 失效目录缓存，下次候选合成即让位（available
 * 返回 false 的贡献会被官方跳过，不会冲突）。
 *
 * 行为与插件 UI 一致：模型 / 等级写 modelDirectories 的会话目录（与座位、官方 /model
 * 弹窗同一份状态），团队协作读写官方 agentTeam 投影与 remote.agentTeams。
 */
import type { ModelSelection } from '@deepseek-ai/dsh-api-session-controller/types'
import type { ModelDirectoryState } from '@deepseek-ai/dsh-client-ui-model-selection/client'
import {
  IconDataOutlineRegular,
  IconSlidersTwoOutlineRegular,
  IconUsersOutlineRegular,
} from '@deepseek-ai/dsh-client-ui-primitives/client'
import type { IconProps } from '@deepseek-ai/dsh-client-ui-primitives/client'
import type { SessionId } from '@deepseek-ai/dsh-session/types'
import type { ComponentType } from 'react'
import { currentModelOf, effortFor, findOption, optionKey } from './types.js'

/** 一条能力对应的命令。 */
export type CapabilityId = 'model' | 'effort' | 'team'

/** 一条能力的识别与展示规则。 */
export interface CapabilitySpec {
  readonly id: CapabilityId
  /** 命令名（官方约定：单数小写）。 */
  readonly command: string
  /** 常见别名（官方若改名，名字通道也能命中）。 */
  readonly aliases: readonly string[]
  /** 命令行标题的文案 key。 */
  readonly labelKey: string
  /** 菜单行说明的文案 key。 */
  readonly descriptionKey: string
  /** 菜单行图标（官方图标集）。 */
  readonly icon: ComponentType<IconProps>
  /**
   * 官方**客户端贡献**已经提供这条命令时填它的包名：它不进 host 命令表，register 的
   * 先后顺序又不保证（本插件先执行就会把官方名字抢走、让官方那头抛 duplicate），
   * 所以必须显式让位，而不是等 register 抛错。官方哪天真把它去掉了，删这一行即可。
   */
  readonly providedByClient?: string
}

/** 官方 host 命令描述符里本模块用得到的字段。 */
export interface CommandDescriptorLike {
  readonly name: string
  readonly description: string
  readonly definitionId?: string
}

/** 弹窗选项（官方 SelectOption 的结构子集）。 */
export interface SelectOptionLike {
  readonly id: string
  readonly label: string
  readonly badge?: string
  readonly detail?: string
  readonly group?: { readonly name: string; readonly label: string }
  readonly active?: boolean
}

/** 弹窗搜索文案。 */
export interface SearchLabelsLike {
  readonly placeholder: string
  readonly empty: string
  readonly noResults: string
}

/** 客户端命令的 UI 行为（action = 无参执行；popupSelect = 弹窗选择）。 */
export type CommandUiSpecLike =
  | { readonly kind: 'action'; run(session: OperationSession): void }
  | {
      readonly kind: 'popupSelect'
      readonly searchMode?: 'substring' | 'fuzzy-label'
      searchLabels?(): SearchLabelsLike
      options(session: OperationSession, signal: AbortSignal): Promise<readonly SelectOptionLike[]>
      onSelect(option: SelectOptionLike, session: OperationSession): void | Promise<void>
    }

/** 命令回调能拿到的会话上下文（官方 ClientSessionContext 只有 sessionId）。 */
export interface OperationSession {
  readonly sessionId: SessionId
}

/** 官方客户端命令贡献的结构子集。 */
export interface CommandContributionLike {
  readonly name: string
  label?(): string
  description?(): string
  readonly icon?: ComponentType<IconProps>
  available(session: OperationSession): boolean
  readonly ui: CommandUiSpecLike
}

/** ctx.commandUi 的最小面。 */
export interface CommandUiLike {
  register(contribution: CommandContributionLike): () => void
}

/** 会话目录（官方 model-selection 服务，与座位共享）。 */
export interface ModelDirectoriesLike {
  directoryFor(sessionId: SessionId): {
    readonly store: { getSnapshot(): ModelDirectoryState }
    load(): Promise<unknown>
    select(
      selection: ModelSelection,
    ): Promise<{ readonly ok: boolean; readonly error?: { readonly message?: string } }>
  }
}

/** 官方会话控制器的最小面（只要子代理判定与投影读取）。 */
export interface SessionsLike {
  subagentAddress(sessionId: SessionId): unknown
  binding(sessionId: SessionId): { readonly session: { readonly projections: unknown } } | undefined
}

/** 官方命令目录远端面（remote.commands）。 */
export interface CommandCatalogLike {
  list(
    sessionId: SessionId,
  ): Promise<
    | { readonly ok: true; readonly value: readonly CommandDescriptorLike[] }
    | { readonly ok: false; readonly error: { readonly code: string; readonly message: string } }
  >
}

/** 官方团队协作远端面（remote.agentTeams）。 */
export interface AgentTeamsRemoteLike {
  setEnabled(
    sessionId: SessionId,
    enabled: boolean,
  ): Promise<{ readonly ok: boolean; readonly error?: { readonly message?: string } }>
}

/** 安装所需的依赖面（由 client 入口按注入结果传入，便于单测替身）。 */
export interface CommandDeps {
  readonly commandUi: CommandUiLike
  /** 文案函数（命名空间已绑定）。 */
  readonly t: (key: string, params?: Record<string, unknown>) => string
  /** 命令目录远端面；缺失时不做 host 侧判定（命令不显示，避免撞车）。 */
  readonly catalog?: CommandCatalogLike
  /** 团队协作远端面；缺失时 /team 不显示。 */
  readonly agentTeams?: () => AgentTeamsRemoteLike | undefined
  readonly directories?: ModelDirectoriesLike
  readonly sessions?: SessionsLike
  /** 当前会话列表（用于注册后预热 host 命令判定，避免第一次打开菜单时命令缺席）。 */
  sessionIds?(): readonly SessionId[]
  /** 订阅会话列表变化（新会话出现时重新预热）。 */
  onSessionsChange?(listener: () => void): void
  /** 订阅官方命令目录变更（失效 host 侧判定缓存）。 */
  onCommandsChange?(listener: () => void): void
  /** 日志面。 */
  readonly logger?: { warn(message: string): void }
}

/** 一条能力的安装结果。 */
export interface InstalledCapability {
  readonly id: CapabilityId
  readonly name: string
  /** registered = 我们注册了；taken = 官方客户端贡献已占用；failed = 注册/依赖失败。 */
  readonly outcome: 'registered' | 'taken' | 'failed'
}

/** 安装选项（测试用）。 */
export interface InstallOptions {
  /** 只装指定的能力（默认三条）。 */
  readonly caps?: readonly CapabilityId[]
}

/** 三条能力：名字沿用官方约定（单数小写），别名覆盖官方可能的改名。 */
export const CAPABILITIES: readonly CapabilitySpec[] = [
  {
    id: 'model',
    command: 'model',
    aliases: ['models', 'switch-model'],
    labelKey: 'command.model.label',
    descriptionKey: 'command.model.description',
    icon: IconDataOutlineRegular,
    providedByClient: '@deepseek-ai/dsh-client-ui-model-selection',
  },
  {
    id: 'effort',
    command: 'effort',
    aliases: ['reasoning', 'reasoning-effort', 'efforts'],
    labelKey: 'command.effort.label',
    descriptionKey: 'command.effort.description',
    icon: IconSlidersTwoOutlineRegular,
  },
  {
    id: 'team',
    command: 'team',
    aliases: ['agent-team', 'teamwork'],
    labelKey: 'command.team.label',
    descriptionKey: 'command.team.description',
    icon: IconUsersOutlineRegular,
  },
]

/** 命令名 / 定义标识 / 标识模式三通道判定：这条 host 命令是不是在做同一件事。 */
export function matchesCapability(
  descriptor: CommandDescriptorLike,
  spec: CapabilitySpec,
): boolean {
  const name = descriptor.name.toLowerCase()
  if (name === spec.command || spec.aliases.includes(name)) return true
  const id = descriptor.definitionId?.toLowerCase()
  if (id === undefined) return false
  for (const candidate of [spec.command, ...spec.aliases]) {
    if (id === candidate || id.endsWith('command-' + candidate)) return true
    if (id.endsWith('/' + candidate) || id.endsWith(':' + candidate)) return true
  }
  return false
}

/** 客户端非 hook 读投影：团队协作当前值（官方 ProjectionValueStore 有 get / faceOf）。 */
export function teamEnabledOf(sessions: SessionsLike, sessionId: SessionId): boolean | undefined {
  const store = sessions.binding(sessionId)?.session.projections as
    | {
        get?(key: string): unknown
        faceOf?(key: string): { getSnapshot?(): unknown; get?(): unknown }
      }
    | undefined
  if (store === undefined) return undefined
  const value =
    typeof store.get === 'function'
      ? store.get('agentTeam')
      : (store.faceOf?.('agentTeam')?.getSnapshot?.() ?? store.faceOf?.('agentTeam')?.get?.())
  const enabled = (value as { enabled?: unknown } | undefined)?.enabled
  return enabled === true ? true : enabled === false ? false : undefined
}

/** host 命令目录的探测结论。 */
type HostVerdict = 'pending' | 'clear' | 'taken' | 'failed'

/** 安装入口的内部状态。 */
interface InstallContext {
  readonly deps: CommandDeps
  readonly logger: { warn(message: string): void }
  /** 每个会话的 host 命令目录（拉一次，供三条能力各自判定）；'failed' = 拉取失败。 */
  readonly catalogs: Map<string, readonly CommandDescriptorLike[] | 'failed'>
  /** 正在拉取的会话（避免并发重复请求）。 */
  readonly loading: Set<string>
}

/**
 * 判定某个会话的 host 命令表里是否已经有「同功能」命令。
 *
 * 目录按会话缓存、三条能力各自比对：缓存不能按能力存结论，否则先被问到的能力会把
 * 自己的判定结果串给另外两条（实测过：model 先返回 clear，effort 跟着显示，冲突）。
 */
function hostVerdictOf(
  ctx: InstallContext,
  sessionId: SessionId,
  spec: CapabilitySpec,
): HostVerdict {
  const cached = ctx.catalogs.get(sessionId)
  if (cached === 'failed') return 'failed'
  if (cached === undefined) {
    if (ctx.deps.catalog === undefined) {
      // 目录远端面缺失（宿主版本/注入问题）：不缓存失败，等服务出现后自动恢复。
      return 'failed'
    }
    if (!ctx.loading.has(sessionId)) {
      ctx.loading.add(sessionId)
      void ctx.deps.catalog
        .list(sessionId)
        .then((result) => {
          if (!result.ok) {
            // 失败不缓存：会话历史可能还没打开（服务端要求 retained session），
            // 下次候选合成再试，别把这条命令永久钉死。
            ctx.logger.warn(
              'catalog list failed for ' +
                String(sessionId) +
                ': ' +
                result.error.code +
                ' ' +
                result.error.message,
            )
            return
          }
          ctx.catalogs.set(sessionId, result.value)
        })
        .catch((error) => {
          ctx.logger.warn(
            'catalog list threw for ' +
              String(sessionId) +
              ': ' +
              (error instanceof Error ? error.message : String(error)),
          )
        })
        .finally(() => {
          ctx.loading.delete(sessionId)
        })
    }
    return 'pending'
  }
  return cached.some((descriptor) => matchesCapability(descriptor, spec)) ? 'taken' : 'clear'
}

/** 弹窗搜索文案（按能力选空态说明）。 */
function searchLabelsFor(ctx: InstallContext, spec: CapabilitySpec): SearchLabelsLike {
  const emptyKey = spec.id === 'effort' ? 'command.effort.empty' : 'command.search.empty'
  return {
    placeholder: ctx.deps.t('command.search.placeholder'),
    empty: ctx.deps.t(emptyKey),
    noResults: ctx.deps.t('command.search.noResults'),
  }
}

/** 会话目录（不可用时抛错：弹窗会把错误摊给用户，而不是静默空列表）。 */
function directoryOf(ctx: InstallContext, sessionId: SessionId) {
  const directories = ctx.deps.directories
  if (directories === undefined) throw new Error(ctx.deps.t('command.model.unavailable'))
  return directories.directoryFor(sessionId)
}

/** 模型弹窗：列出目录里的全部模型（与座位菜单同一份数据）。 */
function modelPopup(ctx: InstallContext): CommandUiSpecLike {
  const { t } = ctx.deps
  return {
    kind: 'popupSelect',
    searchMode: 'fuzzy-label',
    searchLabels: () => searchLabelsFor(ctx, CAPABILITIES[0]!),
    options: async (session) => {
      const directory = directoryOf(ctx, session.sessionId)
      await directory.load().catch(() => undefined)
      const state = directory.store.getSnapshot()
      return state.groups.flatMap((group) =>
        group.models.map((model) => ({
          id: optionKey(group.id, model.id),
          label: model.name,
          detail: group.name,
          group: { name: group.id, label: group.name },
          active: state.current?.provider === group.id && state.current.model === model.id,
        })),
      )
    },
    onSelect: async (option, session) => {
      const directory = directoryOf(ctx, session.sessionId)
      const state = directory.store.getSnapshot()
      const row = findOption(state.groups, option.id)
      if (row === undefined) throw new Error(t('command.model.failed', { message: option.id }))
      const result = await directory.select({
        provider: row.provider.id,
        model: row.model.id,
        ...(effortFor(row, state) === undefined ? {} : { reasoningEffort: effortFor(row, state) }),
      })
      if (!result.ok)
        throw new Error(result.error?.message ?? t('command.model.failed', { message: option.id }))
    },
  }
}

/** 等级弹窗：列出当前模型的推理等级（与座位滑块同一份数据）。 */
function effortPopup(ctx: InstallContext): CommandUiSpecLike {
  const { t } = ctx.deps
  const spec = CAPABILITIES[1]!
  return {
    kind: 'popupSelect',
    searchMode: 'substring',
    searchLabels: () => searchLabelsFor(ctx, spec),
    options: async (session) => {
      const directory = directoryOf(ctx, session.sessionId)
      await directory.load().catch(() => undefined)
      const state = directory.store.getSnapshot()
      const row = currentModelOf(state)
      const efforts = row?.model.reasoning?.efforts ?? []
      const activeId =
        state.current?.reasoningEffort ?? row?.model.reasoning?.defaultEffort ?? efforts[0]?.id
      return efforts.map((effort) => ({
        id: effort.id,
        label: effort.name,
        active: effort.id === activeId,
      }))
    },
    onSelect: async (option, session) => {
      const directory = directoryOf(ctx, session.sessionId)
      const state = directory.store.getSnapshot()
      const current = state.current
      if (current === null) throw new Error(t('command.effort.noSelection'))
      const result = await directory.select({
        provider: current.provider,
        model: current.model,
        reasoningEffort: option.id,
      })
      if (!result.ok) throw new Error(result.error?.message ?? t('command.effort.failed'))
    },
  }
}

/** 团队协作：无参切换（与输入区开关同一份投影与远端面）。 */
function teamAction(ctx: InstallContext): CommandUiSpecLike {
  const { deps } = ctx
  return {
    kind: 'action',
    run: (session) => {
      void (async () => {
        const teams = deps.agentTeams?.()
        const sessions = deps.sessions
        if (teams === undefined || sessions === undefined) return
        const enabled = teamEnabledOf(sessions, session.sessionId)
        if (enabled === undefined) return
        try {
          const result = await teams.setEnabled(session.sessionId, !enabled)
          if (!result.ok) {
            ctx.logger.warn(
              'toggle team mode failed: ' + (result.error?.message ?? 'unknown error'),
            )
          }
        } catch (error) {
          ctx.logger.warn(
            'toggle team mode failed: ' + (error instanceof Error ? error.message : String(error)),
          )
        }
      })()
    },
  }
}

/** 按能力构造一条客户端贡献。 */
function buildContribution(ctx: InstallContext, spec: CapabilitySpec): CommandContributionLike {
  const { deps } = ctx
  const available = (session: OperationSession): boolean => {
    const sessions = deps.sessions
    if (sessions === undefined) return false
    // 子代理会话不可切换（与官方 /model 贡献同一判定）。
    if (sessions.subagentAddress(session.sessionId) !== undefined) return false
    if (spec.id === 'team' && deps.agentTeams?.() === undefined) return false
    // 只有「确认 host 命令表里已有同功能命令」才让位；判定未就绪（会话正忙/preset 差异）
    // 或拉取失败时先照常显示 —— 否则命令会因为一次目录拉不到而永久缺席。
    return hostVerdictOf(ctx, session.sessionId, spec) !== 'taken'
  }
  const shared = {
    name: spec.command,
    label: () => deps.t(spec.labelKey),
    description: () => deps.t(spec.descriptionKey),
    icon: spec.icon,
    available,
  }
  if (spec.id === 'team') return { ...shared, ui: teamAction(ctx) }
  if (spec.id === 'effort') return { ...shared, ui: effortPopup(ctx) }
  return { ...shared, ui: modelPopup(ctx) }
}

/** 预热：用当前会话列表把 host 命令目录拉一遍，避免首次打开菜单时命令因「判定未就绪」缺席。 */
function warmCatalogs(ctx: InstallContext): void {
  const ids = ctx.deps.sessionIds?.() ?? []
  const sessions = ctx.deps.sessions
  let warmed = 0
  for (const sessionId of ids) {
    if (warmed >= 5) break
    // 子代理会话没有自己的命令目录（拉取会得到 session/agent-busy），跳过。
    if (sessions?.subagentAddress(sessionId) !== undefined) continue
    // spec 只参与比对，预热阶段随便传一条；目的是把目录拉进缓存。
    hostVerdictOf(ctx, sessionId, CAPABILITIES[0]!)
    warmed += 1
  }
}

/** 真正执行注册（延迟一个宏任务后调用）。 */
function registerAll(
  ctx: InstallContext,
  wanted: readonly CapabilityId[],
): readonly InstalledCapability[] {
  const installed: InstalledCapability[] = []
  for (const spec of CAPABILITIES) {
    if (!wanted.includes(spec.id)) continue
    // 官方客户端贡献已经提供这条命令：显式让位（register 顺序不保证，不能等撞错）。
    if (spec.providedByClient !== undefined) {
      installed.push({ id: spec.id, name: spec.command, outcome: 'taken' })
      continue
    }
    try {
      ctx.deps.commandUi.register(buildContribution(ctx, spec))
      installed.push({ id: spec.id, name: spec.command, outcome: 'registered' })
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error)
      // 官方客户端贡献先注册了同名命令：让位（这就是「已有则跳过」的客户端通道）。
      if (/duplicate contribution/i.test(message)) {
        installed.push({ id: spec.id, name: spec.command, outcome: 'taken' })
        continue
      }
      ctx.logger.warn('register /' + spec.command + ' failed: ' + message)
      installed.push({ id: spec.id, name: spec.command, outcome: 'failed' })
    }
  }
  return installed
}

/**
 * 安装客户端命令贡献（延迟一个宏任务，先让官方插件把同功能命令注册完）。
 * @param deps - 注入好的依赖面（命令 UI、会话、目录、远端面、文案）。
 * @param options - 安装选项（只装部分能力）。
 * @returns 每条能力的安装结果（延迟注册完成后落定）。
 */
export async function installCommandFallbacks(
  deps: CommandDeps,
  options: InstallOptions = {},
): Promise<readonly InstalledCapability[]> {
  const logger = deps.logger ?? {
    warn: (message: string) => console.warn('[dsh-model-seat] ' + message),
  }
  const ctx: InstallContext = {
    deps: { ...deps, logger },
    logger,
    catalogs: new Map(),
    loading: new Set(),
  }
  const wanted = options.caps ?? CAPABILITIES.map((spec) => spec.id)
  deps.onCommandsChange?.(() => {
    ctx.catalogs.clear()
    ctx.loading.clear()
  })
  // 官方客户端贡献（/file、/model…）和本插件在同一个加载批次里，先后顺序不保证：
  // 推迟一个宏任务再注册，官方那批（含将来新增的）已经就位，撞名会走 duplicate 让位。
  await new Promise<void>((resolve) => {
    setTimeout(resolve, 0)
  })
  const installed = registerAll(ctx, wanted)
  warmCatalogs(ctx)
  deps.onSessionsChange?.(() => warmCatalogs(ctx))
  return installed
}
