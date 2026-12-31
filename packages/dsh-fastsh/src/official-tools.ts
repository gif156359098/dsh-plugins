import type { Context } from '@deepseek-ai/cordis'
import type { ResolvedSettings } from './config.js'
import type { FastshRuntime } from './runtime.js'

/**
 * 官方同类工具 → FastSH 替代工具。只列出 FastSH 完整覆盖的 8 个工具；
 * read_image、web_*、jobs、schedule、subagent*、todo/goal/skill/present 以及
 * 所有第三方插件工具都不在此表，永远保持可见。
 */
export const OFFICIAL_TOOL_REPLACEMENTS = {
  pwsh: ['fastsh_run', 'fastsh_batch'],
  bash: ['fastsh_run', 'fastsh_batch'],
  read: ['fastfs_read'],
  write: ['fastfs_write'],
  edit: ['fastfs_edit'],
  apply_patch: ['fastfs_patch'],
  grep: ['fastfs_grep'],
  glob: ['fastfs_glob'],
} as const satisfies Record<string, readonly string[]>

export type OfficialToolName = keyof typeof OFFICIAL_TOOL_REPLACEMENTS

export const OFFICIAL_TOOL_NAMES = Object.keys(OFFICIAL_TOOL_REPLACEMENTS) as OfficialToolName[]

/** 官方 guidance section（tool:<name>）的内存替换文本：强调优先使用 FastSH 对应工具。 */
export const OFFICIAL_GUIDANCE_REWRITES: Readonly<Record<OfficialToolName, string>> = {
  pwsh: 'Prefer fastsh_run for shell commands (or fastsh_batch for parallel and DAG jobs) over pwsh.',
  bash: 'Prefer fastsh_run for shell commands (or fastsh_batch for parallel and DAG jobs) over bash.',
  read: 'Prefer fastfs_read over read, cat, sed, head, or tail to inspect text files; it supports startLine, endLine, and maxLines for line ranges.',
  write: 'Prefer fastfs_write over write to create or overwrite files.',
  edit: 'Prefer fastfs_edit over edit for targeted changes.',
  apply_patch: 'Prefer fastfs_patch over apply_patch for multi-file patches.',
  grep: 'Prefer fastfs_grep over grep, rg, or shell grep to search file contents.',
  glob: 'Prefer fastfs_glob over glob or shell find to find files by pattern.',
}

export interface PromptSectionLike {
  readonly name: string
  readonly text: string
  readonly [key: string]: unknown
}

export interface PromptPresentationLike {
  readonly sections: readonly PromptSectionLike[]
  readonly [key: string]: unknown
}

/**
 * 纯函数：把已被替换的官方工具对应的非空 guidance section 文本改写为 FastSH 指引。
 * 空文本（官方工具已被隐藏）与非官方 section 保持原样；没有变化时返回原数组。
 */
export function rewriteOfficialGuidance<T extends PromptSectionLike>(
  sections: readonly T[],
  replaced: ReadonlySet<OfficialToolName>,
): readonly T[] {
  if (replaced.size === 0) return sections
  let changed = false
  const next = sections.map((section) => {
    const match = /^tool:(.+)$/.exec(section.name)
    if (match === null) return section
    const official = match[1] as OfficialToolName
    if (!replaced.has(official)) return section
    if (typeof section.text !== 'string' || section.text.trim().length === 0) return section
    const text = OFFICIAL_GUIDANCE_REWRITES[official]
    if (section.text === text) return section
    changed = true
    return { ...section, text }
  })
  return changed ? next : sections
}

interface ToolRestrictionLike {
  allow?: readonly string[]
  deny?: readonly string[]
}

interface ToolsServiceLike {
  get?(name: string, scope?: object): unknown
  getAll?(scope?: object): readonly { name: string }[]
  getRegistration?(name: string, scope?: object): unknown
  restrict?(filter: ToolRestrictionLike): () => void
}

interface AgentLike {
  ctx?: { tools?: ToolsServiceLike }
}

interface EventsLike {
  on(name: string, listener: (...args: unknown[]) => unknown, options?: unknown): () => unknown
}

interface MaskState {
  lift: (() => void) | undefined
  denied: OfficialToolName[]
  disposed: boolean
  chain: Promise<void>
}

export interface OfficialToolOverrides {
  /** 按当前配置/健康状态同步某个 agent 的官方工具隐藏状态。 */
  sync(agent: object): Promise<void>
  /** 对当前已存在的所有 agent 同步一次。 */
  syncAll(): Promise<void>
  /** agent 销毁时解除并清理。 */
  handleDisposed(agent: object): void
  /** 插件卸载时解除全部隐藏并停止后续同步。 */
  dispose(): void
  /** 当前被隐藏的官方工具名（测试与诊断用）。 */
  isMasked(agent: object): readonly string[]
}

function toolsOf(ctx: Context): ToolsServiceLike | undefined {
  const direct = (ctx as unknown as { tools?: ToolsServiceLike }).tools
  if (direct !== undefined && direct !== null && typeof direct === 'object') return direct
  try {
    const getter = (ctx as unknown as { get?: (name: string) => unknown }).get
    if (typeof getter === 'function') {
      const value = getter.call(ctx, 'tools')
      if (value !== null && typeof value === 'object') return value as ToolsServiceLike
    }
  } catch {
    // 可选服务缺失时按不可见处理（fail-open：不隐藏官方工具）。
  }
  return undefined
}

/** 某工具在目标 scope（PTC agent）当前是否可见。 */
export function isToolVisible(ctx: Context, scope: object, name: string): boolean {
  const tools = toolsOf(ctx)
  if (tools === undefined) return false
  try {
    if (typeof tools.getRegistration === 'function') {
      return tools.getRegistration(name, scope) !== undefined
    }
    if (typeof tools.get === 'function') return tools.get(name, scope) !== undefined
    if (typeof tools.getAll === 'function') {
      return tools.getAll(scope).some((tool) => tool.name === name)
    }
  } catch {
    return false
  }
  return false
}

/** PTC 根只暴露 run_code 入口；native 根没有 run_code，据此区分预设模式。 */
export function isPtcScope(ctx: Context, scope: object): boolean {
  const tools = toolsOf(ctx)
  if (tools === undefined) return false
  try {
    if (typeof tools.get === 'function') return tools.get('run_code', scope) !== undefined
    if (typeof tools.getAll === 'function') {
      return tools.getAll(scope).some((tool) => tool.name === 'run_code')
    }
  } catch {
    return false
  }
  return false
}

function agentFrom(payload: unknown): object | undefined {
  if (payload === null || typeof payload !== 'object') return undefined
  const agent = (payload as Record<string, unknown>).agent
  return agent !== null && typeof agent === 'object' ? agent : undefined
}

function scopeFromContext(context: unknown): object | undefined {
  if (context === null || typeof context !== 'object') return undefined
  const record = context as Record<string, unknown>
  const agent = record.agent
  if (agent !== null && typeof agent === 'object') return agent
  const scope = record.scope
  return scope !== null && typeof scope === 'object' ? scope : undefined
}

function agentTools(agent: object): ToolsServiceLike | undefined {
  const tools = (agent as AgentLike).ctx?.tools
  return tools !== undefined && tools !== null && typeof tools === 'object' ? tools : undefined
}

function sameDeny(a: readonly string[], b: readonly string[]): boolean {
  return a.length === b.length && a.every((name, index) => name === b[index])
}

/**
 * 创建官方同类工具替换控制器：
 * - 提示词层：监听 system-prompt/assemble，在内存里把官方工具 guidance 改写为 FastSH 指引
 *   （只改被替代且对应 FastSH 工具可见的 section；不改工具声明本身）；
 * - 工具层：开关开启、FastSH 健康、PTC 模式下，按 agent 用 deny 黑名单隐藏官方同类工具；
 * - 零侵入：所有状态只存在于本插件生命周期内，开关关闭/插件卸载/健康检查失败时自动解除。
 */
export function createOfficialToolOverrides(
  ctx: Context,
  rt: Pick<FastshRuntime, 'isHealthy'>,
  getSettings: () => ResolvedSettings,
): OfficialToolOverrides {
  const eventBus = ctx as unknown as EventsLike
  const states = new Map<object, MaskState>()
  const disposedAgents = new WeakSet<object>()
  let closed = false

  const lift = (state: MaskState): void => {
    const disposer = state.lift
    state.lift = undefined
    state.denied = []
    if (disposer === undefined) return
    try {
      disposer()
    } catch {
      // agent scope 已销毁时 disposer 可能已失效；忽略即可。
    }
  }

  const replacedToolsFor = async (agent: object): Promise<OfficialToolName[]> => {
    if (closed) return []
    const settings = getSettings()
    if (!settings.replaceOfficialTools) return []
    if (!(await rt.isHealthy())) return []
    if (!isPtcScope(ctx, agent)) return []
    const replaced: OfficialToolName[] = []
    for (const official of OFFICIAL_TOOL_NAMES) {
      if (official === 'bash' && settings.preserveOfficialBash) continue
      const replacements = OFFICIAL_TOOL_REPLACEMENTS[official]
      if (replacements.some((name) => isToolVisible(ctx, agent, name))) replaced.push(official)
    }
    return replaced
  }

  const sync = (agent: object): Promise<void> => {
    if (closed || disposedAgents.has(agent)) return Promise.resolve()
    let state = states.get(agent)
    if (state === undefined) {
      state = { lift: undefined, denied: [], disposed: false, chain: Promise.resolve() }
      states.set(agent, state)
    }
    const target = state
    target.chain = target.chain
      .then(async () => {
        if (closed || target.disposed || disposedAgents.has(agent)) return
        let deny: OfficialToolName[] = []
        try {
          deny = await replacedToolsFor(agent)
        } catch {
          deny = []
        }
        if (closed || target.disposed || disposedAgents.has(agent)) return
        if (sameDeny(target.denied, deny)) return
        lift(target)
        if (deny.length === 0) return
        try {
          const tools = agentTools(agent)
          if (tools === undefined || typeof tools.restrict !== 'function') return
          const disposer = tools.restrict({ deny })
          if (typeof disposer === 'function') {
            target.lift = disposer
            target.denied = deny
          }
        } catch {
          // fail-open：restrict 失败时保持官方工具可见。
        }
      })
      .catch(() => undefined)
    return target.chain
  }

  eventBus.on(
    'agent/created',
    (payload) => {
      const agent = agentFrom(payload)
      if (agent === undefined) return undefined
      return sync(agent).then(() => undefined)
    },
    { global: true },
  )

  eventBus.on(
    'agent/pre-step',
    async (payload, next) => {
      const agent = agentFrom(payload)
      if (agent !== undefined) await sync(agent)
      const proceed = next as (() => Promise<unknown>) | undefined
      return typeof proceed === 'function' ? proceed() : undefined
    },
    { global: true },
  )

  eventBus.on(
    'system-prompt/assemble',
    async (assembly, context, next) => {
      const proceed = next as (() => Promise<PromptPresentationLike>) | undefined
      const result =
        typeof proceed === 'function' ? await proceed() : (assembly as PromptPresentationLike)
      try {
        const target = scopeFromContext(context)
        if (target === undefined) return result
        const replaced = await replacedToolsFor(target)
        if (replaced.length === 0) return result
        const sections = Array.isArray(result.sections) ? result.sections : []
        const rewritten = rewriteOfficialGuidance(sections, new Set(replaced))
        return rewritten === sections ? result : { ...result, sections: rewritten }
      } catch {
        return result
      }
    },
    { global: true },
  )

  const listAgents = (): object[] => {
    try {
      const getter = (ctx as unknown as { get?: (name: string) => unknown }).get
      if (typeof getter !== 'function') return []
      const service = getter.call(ctx, 'agents') as { list?: () => unknown } | undefined
      if (service === undefined || typeof service.list !== 'function') return []
      const list = service.list()
      return Array.isArray(list)
        ? list.filter((entry): entry is object => entry !== null && typeof entry === 'object')
        : []
    } catch {
      return []
    }
  }

  return {
    sync,
    syncAll: async () => {
      await Promise.all(listAgents().map((agent) => sync(agent)))
    },
    handleDisposed(agent: object): void {
      if (agent === null || typeof agent !== 'object') return
      disposedAgents.add(agent)
      const state = states.get(agent)
      if (state === undefined) return
      state.disposed = true
      lift(state)
      states.delete(agent)
    },
    dispose(): void {
      closed = true
      for (const state of states.values()) {
        state.disposed = true
        lift(state)
      }
      states.clear()
    },
    isMasked(agent: object): readonly string[] {
      return states.get(agent)?.denied ?? []
    },
  }
}
