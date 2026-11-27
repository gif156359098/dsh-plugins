/**
 * 注入引擎：把一个会话的「子代理模型选择」投影状态（projection cell.state）
 * 改写为当前全局配置，并主动落一次 projcache。zero-IO（不碰会话日志）。
 *
 * 为什么需要它：会话创建时把 allowedModels 固化成事件（first-wins、append-only），
 * 旧会话读不到新配置。官方没有「设置投影」的公开写 API，只能运行时改写 cell.state。
 *
 * 全部内部访问都做特征检测 + try/catch（fail-soft），任何异常都不外抛。
 */

/** 官方投影 key（subagentModelSelection 的 stateKey）；仅作 fallback，优先从注册表反查。 */
export const POLICY_KEY = 'subagentModelSelectionPolicy'
export const POLICY_STATE_VERSION = 1

export interface AllowedModelRoute {
  provider: string
  model: string
}

export interface CurrentSelection {
  enabled: boolean
  allowedModels: AllowedModelRoute[]
}

export type SyncStatus = 'updated' | 'skipped' | 'failed'

export interface SyncResult {
  status: SyncStatus
  reason?: string
  current?: AllowedModelRoute[]
}

export interface SyncDeps {
  /** ctx.get('sessionProjections') —— 投影注册表（内部结构访问，可为 undefined）。 */
  projections?: unknown
  /** ctx.get('sessionProjectionCache') —— 提供 write(session)（public API）。 */
  projectionCache?: { write(session: unknown): Promise<unknown> } | undefined
  /** ctx.get('subagentModelSelection') —— 提供 current()。 */
  selection?: { current(): CurrentSelection } | undefined
  /** 可选：返回当前「provider → 已注册 model 集合」，用于剔除失效 route。 */
  providers?: (() => Map<string, Set<string>>) | undefined
}

function recordOf(value: unknown): Record<string, unknown> | undefined {
  return value !== null && typeof value === 'object'
    ? (value as Record<string, unknown>)
    : undefined
}

/** 规范化并校验 route 数组；畸形返回 undefined。 */
export function normalizeRoutes(value: unknown): AllowedModelRoute[] | undefined {
  if (!Array.isArray(value)) return undefined
  const out: AllowedModelRoute[] = []
  const seen = new Set<string>()
  for (const item of value) {
    const r = recordOf(item)
    if (!r) return undefined
    const provider = r.provider
    const model = r.model
    if (typeof provider !== 'string' || provider.length === 0) return undefined
    if (typeof model !== 'string' || model.length === 0) return undefined
    const key = provider + '\u0000' + model
    if (seen.has(key)) return undefined
    seen.add(key)
    out.push({ provider, model })
  }
  return out
}

/** 严格形状（只保留 provider/model）后比较相等。 */
export function sameRoutes(a: unknown, b: AllowedModelRoute[]): boolean {
  const na = normalizeRoutes(a)
  if (na === undefined) return false
  if (na.length !== b.length) return false
  for (let i = 0; i < na.length; i++) {
    if (na[i].provider !== b[i].provider || na[i].model !== b[i].model) return false
  }
  return true
}

/**
 * 只剔除「provider 已不在注册表」的 route，且保底 1 条：过滤后为空返回 undefined
 * （调用方跳过、保持原值）。providers 未提供时不做过滤。
 */
export function filterByProviders(
  routes: AllowedModelRoute[],
  providers: Map<string, Set<string>> | undefined,
): AllowedModelRoute[] | undefined {
  if (providers === undefined) return routes
  const kept = routes.filter((r) => providers.has(r.provider))
  if (kept.length === 0) return undefined
  return kept
}

/** 从注册表反查投影 registration（key 优先，其次按 stateVersion+形状）。 */
function findRegistration(
  projections: Record<string, unknown>,
  key: string,
): Record<string, unknown> | undefined {
  const regs = projections.registrations
  if (!(regs instanceof Map)) return undefined
  const direct = regs.get(key) as unknown
  const d = recordOf(direct)
  if (d && recordOf(d.def)) return d
  // fallback：扫描 stateVersion 匹配且 stateSchema 像 route 数组的定义
  for (const value of regs.values() as Iterable<unknown>) {
    const r = recordOf(value)
    const def = r ? recordOf(r.def) : undefined
    if (!r || !def) continue
    if (def.stateVersion === POLICY_STATE_VERSION && def.key === key) return r
  }
  return undefined
}

/** 读取某会话当前的投影状态（物化 cell）；失败返回 undefined。 */
export function readSessionRoutes(
  projections: unknown,
  session: unknown,
): AllowedModelRoute[] | null {
  const p = recordOf(projections)
  if (!p || typeof p.stateOf !== 'function') return null
  try {
    const state = (p.stateOf as (s: unknown, k: string) => unknown)(session, POLICY_KEY)
    if (state === null || state === undefined) return null
    return normalizeRoutes(state) ?? null
  } catch {
    return null
  }
}

/**
 * 对单个会话执行注入。所有异常吞掉并返回 failed；绝不上抛（保护 session/created listener）。
 */
export async function syncSession(deps: SyncDeps, session: unknown): Promise<SyncResult> {
  try {
    const selection = deps.selection
    if (!selection || typeof selection.current !== 'function') {
      return { status: 'skipped', reason: 'no-selection-service' }
    }
    let current: CurrentSelection
    try {
      current = selection.current()
    } catch {
      return { status: 'failed', reason: 'current-threw' }
    }
    if (!current.enabled) return { status: 'skipped', reason: 'disabled' }

    const projections = recordOf(deps.projections)
    if (!projections || typeof projections.stateOf !== 'function') {
      return { status: 'skipped', reason: 'no-projections' }
    }

    let state: unknown
    try {
      state = (projections.stateOf as (s: unknown, k: string) => unknown)(session, POLICY_KEY)
    } catch {
      return { status: 'failed', reason: 'stateOf-threw' }
    }
    // B1 守卫：仅「会话已有自己的 policy 事件」（state 非 null）才注入；
    // 新会话交给官方 agent/created 的 durable append。
    if (state === null || state === undefined)
      return { status: 'skipped', reason: 'no-policy-event' }

    const registration = findRegistration(projections, POLICY_KEY)
    if (!registration) return { status: 'skipped', reason: 'no-registration' }
    const cells = registration.cells
    let cell: Record<string, unknown> | undefined
    if (cells instanceof WeakMap)
      cell = recordOf((cells as WeakMap<object, unknown>).get(session as object))
    if (!cell) return { status: 'failed', reason: 'no-cell' }
    if (typeof cell.state === 'undefined' && !('state' in cell))
      return { status: 'failed', reason: 'bad-cell' }

    const base = normalizeRoutes(current.allowedModels)
    if (base === undefined || base.length === 0)
      return { status: 'skipped', reason: 'invalid-config' }
    const providers = deps.providers ? deps.providers() : undefined
    const target = filterByProviders(base, providers)
    if (target === undefined) return { status: 'skipped', reason: 'empty-after-filter' }

    if (sameRoutes(state, target))
      return { status: 'skipped', reason: 'already-current', current: target }

    cell.state = target.map((r) => ({ provider: r.provider, model: r.model }))

    const cache = deps.projectionCache
    if (cache && typeof cache.write === 'function') {
      try {
        await cache.write(session)
      } catch {
        // 落盘失败不影响内存新值（下次 checkpoint 会再写）
      }
    }
    return { status: 'updated', current: target }
  } catch {
    return { status: 'failed', reason: 'unexpected' }
  }
}
