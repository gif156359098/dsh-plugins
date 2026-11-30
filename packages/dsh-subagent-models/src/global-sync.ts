/**
 * 全局同步：把「子代理模型选择」的全局 allowedModels 与模型目录对齐。
 *
 * 两种模式（用户在插件设置里选，命令可用 add / full 临时覆盖）：
 * - add：保留你手工排除的模型，追加目录里新出现的；剔除 provider 已不存在的 route。
 * - full：列表直接等于目录全量，手工排除的会被加回来。
 *
 * 写入走官方 `ctx.settings.mutate()`（带 expectedRevision 的 CAS 路径操作），
 * 不手写 cordis.patch.yml。
 */
import type { AllowedModelRoute } from './inject-engine.js'
import type { CatalogSnapshot } from './catalog.js'

/** 全局同步模式。 */
export type GlobalSyncMode = 'add' | 'full'

export interface MergeResult {
  /** 合并后的完整列表。 */
  routes: AllowedModelRoute[]
  /** 相对现有列表新增的条数。 */
  added: number
  /** 相对现有列表移除的条数。 */
  removed: number
}

function routeKeyOf(r: AllowedModelRoute): string {
  return r.provider + '\u0000' + r.model
}

/**
 * 计算把目录合并进现有列表后的结果（纯函数，便于单测）。
 * @param existing - 当前全局 allowedModels。
 * @param catalog - 模型目录快照。
 * @param mode - add 保留手工排除项；full 直接等于目录。
 * @returns 合并结果与增删计数；目录为空时 routes 为空。
 */
export function mergeCatalog(
  existing: readonly AllowedModelRoute[],
  catalog: CatalogSnapshot,
  mode: GlobalSyncMode,
): MergeResult {
  if (catalog.routes.length === 0) return { routes: [], added: 0, removed: 0 }
  const before = new Set(existing.map(routeKeyOf))
  const catalogKeys = new Set(catalog.routes.map(routeKeyOf))
  let routes: AllowedModelRoute[]
  if (mode === 'full') {
    routes = catalog.routes.map((r) => ({ provider: r.provider, model: r.model }))
  } else {
    const kept = existing
      .filter(
        (r) =>
          catalogKeys.has(routeKeyOf(r)) ||
          catalog.providers.some((p) => p.provider === r.provider),
      )
      .map((r) => ({ provider: r.provider, model: r.model }))
    const keptKeys = new Set(kept.map(routeKeyOf))
    const appended = catalog.routes
      .filter((r) => !keptKeys.has(routeKeyOf(r)))
      .map((r) => ({ provider: r.provider, model: r.model }))
    routes = [...kept, ...appended]
  }
  const after = new Set(routes.map(routeKeyOf))
  const added = [...after].filter((k) => !before.has(k)).length
  const removed = [...before].filter((k) => !after.has(k)).length
  return { routes, added, removed }
}

/** settings 服务的写入面（只声明用到的成员，便于单测替身）。 */
export interface SettingsWriter {
  describe(options?: { redactSecrets?: boolean }): unknown
  mutate(
    ns: string,
    ops: readonly { op: 'set'; path: string[]; value: unknown }[],
    expectedRevision?: number,
  ): Promise<void>
}

/** 一次全局同步的结果。 */
export interface GlobalSyncOutcome {
  status: 'updated' | 'unchanged' | 'failed'
  mode: GlobalSyncMode
  added: number
  removed: number
  total: number
  reason?: string
}

function asRecord(value: unknown): Record<string, unknown> | undefined {
  return value !== null && typeof value === 'object'
    ? (value as Record<string, unknown>)
    : undefined
}

/** 从 describe 结果里取出某个 namespace 的 revision。 */
export function namespaceRevision(describeValue: unknown, ns: string): number | undefined {
  const root = asRecord(describeValue)
  const list = root?.namespaces
  if (!Array.isArray(list)) return undefined
  for (const entry of list) {
    const item = asRecord(entry)
    if (item?.ns !== ns) continue
    return typeof item.revision === 'number' ? item.revision : undefined
  }
  return undefined
}

/**
 * 执行一次全局同步。
 * @param deps - 设置写入口、已算好的合并结果与目标 namespace。
 * @returns 结果；任何异常折叠成 failed。
 */
export async function applyGlobalSync(deps: {
  settings: SettingsWriter | undefined
  namespace: string
  merged: MergeResult
  mode: GlobalSyncMode
  current: readonly AllowedModelRoute[]
}): Promise<GlobalSyncOutcome> {
  const total = deps.merged.routes.length
  if (deps.merged.routes.length === 0) {
    return {
      status: 'failed',
      mode: deps.mode,
      added: 0,
      removed: 0,
      total: 0,
      reason: 'empty-catalog',
    }
  }
  if (deps.merged.added === 0 && deps.merged.removed === 0) {
    return { status: 'unchanged', mode: deps.mode, added: 0, removed: 0, total }
  }
  const settings = deps.settings
  if (
    !settings ||
    typeof settings.mutate !== 'function' ||
    typeof settings.describe !== 'function'
  ) {
    return { status: 'failed', mode: deps.mode, added: 0, removed: 0, total, reason: 'no-settings' }
  }
  let revision: number | undefined
  try {
    revision = namespaceRevision(settings.describe({ redactSecrets: true }), deps.namespace)
  } catch {
    revision = undefined
  }
  if (revision === undefined) {
    return {
      status: 'failed',
      mode: deps.mode,
      added: 0,
      removed: 0,
      total,
      reason: 'namespace-missing',
    }
  }
  try {
    await settings.mutate(
      deps.namespace,
      [
        {
          op: 'set',
          path: ['allowedModels'],
          value: deps.merged.routes.map((r) => ({ provider: r.provider, model: r.model })),
        },
        { op: 'set', path: ['enabled'], value: true },
      ],
      revision,
    )
  } catch {
    return {
      status: 'failed',
      mode: deps.mode,
      added: 0,
      removed: 0,
      total,
      reason: 'write-refused',
    }
  }
  return {
    status: 'updated',
    mode: deps.mode,
    added: deps.merged.added,
    removed: deps.merged.removed,
    total,
  }
}
