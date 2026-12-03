/**
 * 子智能体目录的派生逻辑：把官方的会话投影（`subagentCatalog`）、会话列表行与实时状态
 * 合成「每个父会话一棵树」的快照，并提供 token / 时长 / 进度的格式化纯函数。
 *
 * 逐条复刻官方 `dsh-client-ui-subagent` 的 `SubagentCatalog.tsx`（0.2.3-alpha.3）：
 * 官方组件不可 import（只发布 `lib/client.js`），而复刻它的派生规则是「官方如何就如何」
 * 的唯一办法——数值口径、排序、折叠边界都照抄，避免列表看起来被改过。
 */
import type {
  SessionListState,
  SessionProjectionMap,
  SessionProjectionSnapshot,
  SessionSummary,
} from '@deepseek-ai/dsh-api-session-controller/client'
import type { SessionStatusSnapshot } from '@deepseek-ai/dsh-client-ui-session/client'
import type { SessionId } from '@deepseek-ai/dsh-session/types'
import type { Translate } from './locales.js'

export type { Translate }

/** 一个会话的直接子智能体及其实时活动状态。 */
export type SubagentCatalogSnapshot = Omit<SessionProjectionSnapshot, 'values' | 'state'> & {
  state: 'idle' | 'loading' | 'ready' | 'migration-required' | 'error'
  entries: (SessionProjectionMap['subagentCatalog'][number] & {
    activity: 'running' | 'inactive'
  })[]
}

/** 本客户端持有的每个会话的目录。 */
export type Catalogs = Readonly<Record<SessionId, SubagentCatalogSnapshot>>

/** 一个目录条目。 */
export type CatalogEntry = SubagentCatalogSnapshot['entries'][number]

/** 会话列表行，按 id 索引。 */
export type Summaries = Readonly<Record<SessionId, SessionSummary>>

/** 行列表显示的行数上限，超过才出现折叠控制（官方 FOLD_LIMIT）。 */
export const FOLD_LIMIT = 5

/** 列出树里可聚焦的行，按显示顺序（官方 treeItems）。 */
export function treeItems(root: HTMLElement): HTMLElement[] {
  return Array.from(
    root.querySelectorAll<HTMLElement>('[role="treeitem"]:not([aria-disabled="true"])'),
  )
}

/** 紧凑 token 计数，与官方会话统计条同形。 */
export function formatTokens(value: number, t: Translate): string {
  const scaled = (next: number): string =>
    next >= 100 ? String(Math.round(next)) : String(Math.round(next * 10) / 10)
  if (value < 1_000) return String(value)
  if (value < 1_000_000) return t('tokens.thousand', { value: scaled(value / 1_000) })
  return t('tokens.million', { value: scaled(value / 1_000_000) })
}

/** 四个互不重叠的持久计费桶之和。 */
export function tokenTotal(
  usage: SessionProjectionMap['tokenUsage'] | undefined,
): number | undefined {
  return usage === undefined
    ? undefined
    : usage.uncachedInputTokens +
        usage.outputTokens +
        usage.cacheReadTokens +
        usage.cacheWriteTokens
}

/** 一个目录行的活动回合时长（整秒）。 */
export function activityDuration(
  summary: SessionSummary | undefined,
  activity: 'running' | 'inactive',
  now: number,
): number | undefined {
  if (summary === undefined) return undefined
  const timing: SessionProjectionMap['subagentTiming'] | undefined =
    summary.projectionValues?.subagentTiming
  if (timing === undefined) return undefined
  if (timing.active === undefined) return timing.settledMs
  const end = activity === 'running' ? now : timing.active.through
  return timing.settledMs + Math.max(0, end - timing.active.since)
}

/** 拆分后的时长分量。 */
export interface DurationParts {
  seconds: number
  minutes: number
  hours: number
  days: number
  totalMinutes: number
  totalHours: number
}

/** 把毫秒拆成整秒 / 分 / 时 / 天。 */
export function splitDuration(ms: number): DurationParts {
  const totalSeconds = Math.floor(Math.max(0, ms) / 1_000)
  const totalMinutes = Math.floor(totalSeconds / 60)
  const totalHours = Math.floor(totalMinutes / 60)
  return {
    seconds: totalSeconds % 60,
    minutes: totalMinutes % 60,
    hours: totalHours % 24,
    days: Math.floor(totalHours / 24),
    totalMinutes,
    totalHours,
  }
}

/** 按量级递减精度地格式化时长。 */
export function formatDuration(ms: number, t: Translate): string {
  const { seconds, minutes, hours, days, totalMinutes, totalHours } = splitDuration(ms)
  if (days >= 365) {
    const years = Math.floor(days / 365)
    const months = Math.floor((days % 365) / 30)
    return months === 0
      ? t('duration.years', { years })
      : t('duration.yearsMonths', { years, months })
  }
  if (days >= 30) {
    const months = Math.floor(days / 30)
    const remainingDays = days % 30
    return remainingDays === 0
      ? t('duration.months', { months })
      : t('duration.monthsDays', { months, days: remainingDays })
  }
  if (days > 0) {
    return hours === 0 ? t('duration.days', { days }) : t('duration.daysHours', { days, hours })
  }
  if (totalHours > 0) {
    return t('duration.hours', {
      hours: totalHours,
      minutes: String(minutes).padStart(2, '0'),
      seconds: String(seconds).padStart(2, '0'),
    })
  }
  if (totalMinutes > 0) {
    return t('duration.minutes', {
      minutes: totalMinutes,
      seconds: String(seconds).padStart(2, '0'),
    })
  }
  return t('duration.seconds', { seconds })
}

/** 保留整秒精确值的时长（悬停提示与无障碍名称用）。 */
export function formatExactDuration(ms: number, t: Translate): string {
  const { seconds, minutes, hours, days } = splitDuration(ms)
  return days === 0
    ? formatDuration(ms, t)
    : t('duration.exactDays', {
        days,
        hours: String(hours).padStart(2, '0'),
        minutes: String(minutes).padStart(2, '0'),
        seconds: String(seconds).padStart(2, '0'),
      })
}

/** 目录条目没有描述时的显示名。 */
export function entryName(entry: CatalogEntry): string {
  return entry.mode === 'continuable' || entry.mode === 'external'
    ? (entry.name ?? entry.id)
    : entry.id
}

/** 只有本地子智能体最后一次正常结束的回合才带完成标记。 */
export function completedEntry(entry: CatalogEntry, summary: SessionSummary | undefined): boolean {
  return (
    entry.mode !== 'external' &&
    entry.activity === 'inactive' &&
    summary?.projectionValues?.subagentTiming?.lastTurnCompleted === true
  )
}

/** 数出直接成员，不把外部任务或其他未运行条目算成已完成。 */
export function catalogProgress(
  entries: readonly CatalogEntry[],
  summaries: Summaries,
  t: Translate,
): string {
  let completed = 0
  let active = 0
  let inactive = 0
  let external = 0
  for (const entry of entries) {
    if (entry.mode === 'external') external++
    else if (entry.activity === 'running') active++
    else if (completedEntry(entry, summaries[entry.id])) completed++
    else inactive++
  }
  return [
    ...(completed > 0 ? [t('progress.completed', { count: completed })] : []),
    ...(active > 0 ? [t('progress.active', { count: active })] : []),
    ...(inactive > 0 ? [t('progress.inactive', { count: inactive })] : []),
    ...(external > 0 ? [t('progress.external', { count: external })] : []),
  ].join('\u2002·\u2002')
}

/** 只有已确认的子成员才露展开箭头。 */
export function canExpandCatalog(
  entry: CatalogEntry,
  catalogs: Catalogs,
  summaries: Summaries,
): boolean {
  return (
    entry.mode !== 'external' &&
    (catalogs[entry.id]?.entries.length ?? 0) > 0 &&
    summaries[entry.id]?.formatStatus !== 'migration-required' &&
    catalogs[entry.id]?.state !== 'migration-required'
  )
}

/**
 * 由每个已持有会话的投影与实时状态建出全部目录。
 * @param projections - 按会话索引的投影快照。
 * @param summaries - 按 id 索引的会话列表行。
 * @param statuses - 实时会话状态。
 * @returns 按父会话索引的目录。
 */
export function deriveCatalogs(
  projections: SessionListState['projectionsBySession'],
  summaries: SessionListState['byId'],
  statuses: SessionStatusSnapshot,
): Catalogs {
  return Object.fromEntries(
    Object.entries(projections).map(([id, snapshot]) => {
      const projected = snapshot.values.subagentCatalog
      const state =
        snapshot.state === 'idle'
          ? projected === undefined
            ? 'idle'
            : 'ready'
          : snapshot.state === 'migration-required' && projected !== undefined
            ? 'ready'
            : snapshot.state
      return [
        id,
        {
          state,
          error: snapshot.error,
          entries: (projected ?? []).map((entry) => ({
            ...entry,
            activity:
              (statuses.get(entry.id)?.running ?? summaries[entry.id]?.running) === true
                ? ('running' as const)
                : ('inactive' as const),
          })),
        } satisfies SubagentCatalogSnapshot,
      ]
    }),
  )
}

/**
 * 直接子智能体的进度短语，如「2 已完成 · 1 进行中」。
 * @param catalog - 要统计的目录。
 * @param summaries - 会话列表行。
 * @param t - 文案函数。
 * @returns 进度短语；没有条目时为空串。
 */
export function progressOf(
  catalog: SubagentCatalogSnapshot,
  summaries: Summaries,
  t: Translate,
): string {
  return catalogProgress(catalog.entries, summaries, t)
}

/**
 * 把目录准备绑成「即发即忘」的一层读取；失败只记日志，下次展开或重试会再读。
 * @param prepareCatalog - 注入的目录读取动作。
 * @returns 准备某一层的回调。
 */
export function levelPreparer(
  prepareCatalog: (parentSessionId: SessionId) => Promise<void>,
): (sessionId: SessionId) => void {
  return (sessionId) => {
    void prepareCatalog(sessionId).catch((error: unknown) => {
      console.error('[dsh-subagent-info] catalog discovery failed:', error)
    })
  }
}

/**
 * 会话面板里的排序：先运行中的（按开启回合的起点倒序），再其余的（按会话最后更新时间
 * 倒序）；并列时保持目录顺序。
 * @param entries - 会话的直接子智能体，目录顺序。
 * @param summaries - 按 id 索引的会话列表行。
 * @returns 显示顺序的条目。
 */
export function sectionOrder(
  entries: readonly CatalogEntry[],
  summaries: Summaries,
): CatalogEntry[] {
  return entries
    .map((entry) => {
      const summary = summaries[entry.id]
      const running = entry.activity === 'running'
      // 会话创建后才会被更新，所以两者取大就是客户端能拿到的最近活动时间。
      const at = running
        ? (summary?.projectionValues?.subagentTiming?.active?.since ?? entry.createdAt)
        : Math.max(summary?.updatedAt ?? 0, entry.createdAt)
      return { entry, running, at }
    })
    .sort((left, right) => Number(right.running) - Number(left.running) || right.at - left.at)
    .map((row) => row.entry)
}
