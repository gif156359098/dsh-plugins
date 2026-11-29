/**
 * 模型使用记账（localStorage）：`dsh.model-seat.usage.v1`。
 *
 * 只存"切换次数 + 最近一次切换时间"，用于菜单顶部的「常用 / 最近」短名单；
 * 不存任何会话内容。结构损坏时静默重置（用户清过缓存、旧版本残留都可能损坏）。
 */

/** 存储键；同时是版本化命名（v1）。 */
export const USAGE_STORAGE_KEY = 'dsh.model-seat.usage.v1'

/** 单条记账。 */
export interface UsageEntry {
  /** 本机累计切换次数。 */
  count: number
  /** 最近一次切换的毫秒时间戳。 */
  lastUsedAt: number
}

/** `provider/model` → 记账。 */
export type UsageTable = Record<string, UsageEntry>

/** 上限：超过后丢弃最久未使用的条目，避免无限增长。 */
const MAX_ENTRIES = 500

/** 菜单顶部短名单的最大条数。 */
export const SHORTLIST_LIMIT = 5

/** 短名单里的一行身份。 */
export interface ShortlistEntry {
  /** `provider/model`。 */
  key: string
  /** 常用（按次数）还是最近（按时间）；同一模型只算一次，优先"常用"。 */
  kind: 'pinned' | 'recent'
}

/** 浏览器存储句柄；非浏览器环境（单测）返回 null。 */
function storageOf(): Storage | null {
  try {
    return typeof localStorage === 'undefined' ? null : localStorage
  } catch {
    return null
  }
}

/** 读出整张记账表；任何异常都视为空表。 */
export function readUsage(): UsageTable {
  const storage = storageOf()
  if (storage === null) return {}
  try {
    const raw = storage.getItem(USAGE_STORAGE_KEY)
    if (raw === null || raw === '') return {}
    const parsed: unknown = JSON.parse(raw)
    if (typeof parsed !== 'object' || parsed === null) return {}
    const table: UsageTable = {}
    for (const [key, value] of Object.entries(parsed as Record<string, unknown>)) {
      if (typeof value !== 'object' || value === null) continue
      const { count, lastUsedAt } = value as { count?: unknown; lastUsedAt?: unknown }
      if (typeof count !== 'number' || !Number.isFinite(count) || count <= 0) continue
      if (typeof lastUsedAt !== 'number' || !Number.isFinite(lastUsedAt)) continue
      table[key] = { count, lastUsedAt }
    }
    return table
  } catch {
    return {}
  }
}

/** 写回整张表；写失败（配额、隐私模式）静默忽略。 */
export function writeUsage(table: UsageTable): void {
  const storage = storageOf()
  if (storage === null) return
  try {
    storage.setItem(USAGE_STORAGE_KEY, JSON.stringify(table))
  } catch {
    /* 记账是增强功能，失败不影响切换 */
  }
}

/** 记一次切换并写回；返回更新后的表。 */
export function recordUsage(key: string, now = Date.now()): UsageTable {
  const table = readUsage()
  const previous = table[key]
  table[key] = { count: (previous?.count ?? 0) + 1, lastUsedAt: now }
  const keys = Object.keys(table)
  if (keys.length > MAX_ENTRIES) {
    keys
      .sort((a, b) => table[a].lastUsedAt - table[b].lastUsedAt)
      .slice(0, keys.length - MAX_ENTRIES)
      .forEach((expired) => delete table[expired])
  }
  writeUsage(table)
  return table
}

/**
 * 从记账表推出菜单顶部的「常用 + 最近」短名单。
 *
 * 规则：常用按次数、最近按时间，两条队列轮流取（F₁ R₁ F₂ R₂…），同一模型只入榜
 * 一次且优先标成"常用"，总条数不超过 {@link SHORTLIST_LIMIT}。
 * @param table - 记账表。
 * @param limit - 最多几条。
 * @returns 短名单（顺序即展示顺序）。
 */
export function shortlist(table: UsageTable, limit = SHORTLIST_LIMIT): ShortlistEntry[] {
  const entries = Object.entries(table).filter(([, entry]) => entry.count > 0)
  const byCount = [...entries]
    .sort((a, b) => b[1].count - a[1].count || b[1].lastUsedAt - a[1].lastUsedAt)
    .map(([key]) => key)
  const byTime = [...entries].sort((a, b) => b[1].lastUsedAt - a[1].lastUsedAt).map(([key]) => key)
  const result: ShortlistEntry[] = []
  const taken = new Set<string>()
  let favourite = 0
  let recent = 0
  while (result.length < limit && (favourite < byCount.length || recent < byTime.length)) {
    while (favourite < byCount.length && taken.has(byCount[favourite])) favourite += 1
    if (favourite < byCount.length && result.length < limit) {
      const key = byCount[favourite]
      taken.add(key)
      result.push({ key, kind: 'pinned' })
      favourite += 1
    }
    while (recent < byTime.length && taken.has(byTime[recent])) recent += 1
    if (recent < byTime.length && result.length < limit) {
      const key = byTime[recent]
      taken.add(key)
      result.push({ key, kind: 'recent' })
      recent += 1
    }
  }
  return result
}

/** 把选择拼成记账键。 */
export function selectionKey(selection: { provider: string; model: string }): string {
  return `${selection.provider}/${selection.model}`
}
