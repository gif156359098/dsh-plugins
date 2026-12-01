/**
 * 状态快照：把「本会话快照 / 全局配置 / 模型目录」三份数据合成一份视图，
 * 供底部 Icon 与命令弹层共用，避免两边各写一套判断。
 *
 * 差异判定一律按**集合**比较（顺序无关）：同一组模型换序不算不一致。
 */
import type { AllowedModelRoute } from './inject-engine.js'
import type { CatalogSnapshot } from './catalog.js'
import type { GlobalSyncMode } from './global-sync.js'

/** 一条 route 的稳定键。 */
export function routeKey(route: AllowedModelRoute): string {
  return route.provider + '/' + route.model
}

/**
 * 集合相等比较（顺序无关）。
 * @param a - 任意 route 数组。
 * @param b - 任意 route 数组。
 * @returns 两个集合是否完全相同（含元素数量）。
 */
export function sameRouteSet(
  a: readonly AllowedModelRoute[],
  b: readonly AllowedModelRoute[],
): boolean {
  if (a.length !== b.length) return false
  const keys = new Set(a.map(routeKey))
  if (keys.size !== a.length) return false
  for (const route of b) if (!keys.has(routeKey(route))) return false
  return true
}

/** 相对差异：left 缺哪些、多哪些。 */
export interface DiffCount {
  /** left 相对 right 缺少的条数。 */
  added: number
  /** left 相对 right 多出的条数。 */
  removed: number
}

/**
 * 计算 a 相对 b 的差异（集合语义）。
 * @param a - 目标集合。
 * @param b - 基准集合。
 * @returns 需要在 a 里新增/移除的条数。
 */
export function diffOf(
  a: readonly AllowedModelRoute[],
  b: readonly AllowedModelRoute[],
): DiffCount {
  const aKeys = new Set(a.map(routeKey))
  const bKeys = new Set(b.map(routeKey))
  let added = 0
  for (const key of bKeys) if (!aKeys.has(key)) added++
  let removed = 0
  for (const key of aKeys) if (!bKeys.has(key)) removed++
  return { added, removed }
}

/** 一个会话/全局的同步视图。 */
export interface SyncState {
  sessionId: string | null
  /** 本会话投影里的 route；null 表示该会话没有自己的策略事件（新会话）。 */
  session: AllowedModelRoute[] | null
  /** 全局配置。 */
  global: { enabled: boolean; routes: AllowedModelRoute[] }
  /** 模型目录。 */
  catalog: { providers: { provider: string; name: string; models: string[] }[]; ok: boolean }
  /** 本会话快照是否需要同步（无策略事件的会话不计入）。 */
  sessionNeedsSync: boolean
  /** 全局列表是否需要与目录对齐。 */
  globalNeedsSync: boolean
  /** 全局相对目录：还缺多少 / 多了多少。 */
  globalDiff: DiffCount
  /** 本会话相对全局：还缺多少 / 多了多少。 */
  sessionDiff: DiffCount
  /** 全局同步将采用的模式。 */
  mode: GlobalSyncMode
}

/**
 * 计算同步视图。
 * @param input - 会话 route、全局配置、目录、模式。
 * @returns 视图对象。
 */
export function computeSyncState(input: {
  sessionId: string | null
  session: AllowedModelRoute[] | null
  global: { enabled: boolean; routes: AllowedModelRoute[] }
  catalog: CatalogSnapshot
  mode: GlobalSyncMode
  globalDiff: DiffCount
}): SyncState {
  const sessionDiff =
    input.session === null ? { added: 0, removed: 0 } : diffOf(input.session, input.global.routes)
  const sessionNeedsSync =
    input.global.enabled &&
    input.session !== null &&
    !sameRouteSet(input.session, input.global.routes)
  // 未启用也要亮：此时的同步动作是「启用 + 对齐目录」，本身可执行（host 已放行）。
  // 只有「目录为空」（llm 服务缺失）才算无可同步——否则图标会常亮却点不动。
  const globalNeedsSync =
    input.catalog.ok &&
    (input.global.enabled
      ? input.globalDiff.added > 0 || input.globalDiff.removed > 0
      : input.catalog.routes.length > 0)
  return {
    sessionId: input.sessionId,
    session: input.session,
    global: input.global,
    catalog: {
      providers: input.catalog.providers.map((p) => ({
        provider: p.provider,
        name: p.name,
        models: p.models,
      })),
      ok: input.catalog.ok,
    },
    sessionNeedsSync,
    globalNeedsSync,
    globalDiff: input.globalDiff,
    sessionDiff,
    mode: input.mode,
  }
}
