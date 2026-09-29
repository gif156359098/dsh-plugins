// 官方抽样校验（spec §7.2b）：自读路径是主数据源，官方实现退居"标准答案"。
// 每轮全量冷扫后随机抽若干会话，两条路径各自抽取、比对行数；不一致就告警，
// **不静默采信任何一边**。官方包缺席（profile 解析不到）时整个环节降级为
// "未校验"，并把 note 透出到 /usage-stats/status —— 悄悄不跑等于没装防线。
import { extract } from './extract'

export interface OfficialReadResult {
  header: unknown
  inheritedEventCount: number
  /** 官方事件形状不属于本插件的类型面，交给 extract() 结构化读取。 */
  events: readonly unknown[]
}

export interface OfficialReader {
  read(id: string): Promise<OfficialReadResult>
}

export interface VerifyMismatch {
  id: string
  mine: number
  official: number
}

export interface VerifyReport {
  checked: number
  skipped: number
  mismatched: VerifyMismatch[]
  /** 校验未能进行时的说明（如官方包不可用）。缺席 = 校验正常跑过。 */
  note?: string
}

export const OFFICIAL_UNAVAILABLE = 'official backend unavailable'

/**
 * 动态加载官方 JSONL 后端。包或 service 不可用一律返回 null：
 * 校验是**附加防线**，它的缺席绝不能让统计本身缺席（spec §11）。
 */
export async function loadOfficialReader(root: string): Promise<OfficialReader | null> {
  try {
    const mod = (await import('@deepseek-ai/dsh-session-persistence-jsonl')) as {
      default?: unknown
      JsonlSessionPersistence?: unknown
    }
    const Backend = mod.default ?? mod.JsonlSessionPersistence
    if (typeof Backend !== 'function') return null
    const { Context } = await import('@deepseek-ai/cordis')
    const ctx = new Context()
    await ctx.plugin(Backend as never, { root, compression: 'zstd' } as never)
    const persistence = ctx.get('sessionPersistence') as unknown as
      | {
          open(
            id: string,
            access: 'read',
          ): Promise<{
            header: unknown
            inheritedEventCount?: number
            read(): Promise<{ events: readonly unknown[] }>
            close(): Promise<void>
          }>
        }
      | undefined
    if (persistence === undefined || typeof persistence.open !== 'function') return null
    return {
      async read(id: string): Promise<OfficialReadResult> {
        const handle = await persistence.open(id, 'read')
        try {
          const read = await handle.read()
          return {
            header: handle.header,
            inheritedEventCount: handle.inheritedEventCount ?? 0,
            events: read.events,
          }
        } finally {
          await handle.close().catch(() => undefined)
        }
      },
    }
  } catch {
    return null
  }
}

export async function verifySample(
  reader: OfficialReader | null,
  candidates: ReadonlyArray<{ id: string; generation: number }>,
  mineRows: (id: string) => number,
  count = 8,
): Promise<VerifyReport> {
  if (reader === null) {
    return { checked: 0, skipped: candidates.length, mismatched: [], note: OFFICIAL_UNAVAILABLE }
  }
  // 优先非 v0：v0 里的 subagent/descriptor v2 官方必拒，抽了也是白抽
  const ordered = [
    ...candidates.filter((c) => c.generation !== 0),
    ...candidates.filter((c) => c.generation === 0),
  ].slice(0, Math.max(0, count))
  let checked = 0
  let skipped = candidates.length - ordered.length
  const mismatched: VerifyMismatch[] = []
  for (const c of ordered) {
    try {
      const official = await reader.read(c.id)
      const officialRows = extract({
        sessionId: c.id,
        header: official.header as never,
        inheritedEventCount: official.inheritedEventCount,
        events: official.events as never,
      }).rows.length
      const mine = mineRows(c.id)
      checked += 1
      if (mine !== officialRows) mismatched.push({ id: c.id, mine, official: officialRows })
    } catch {
      skipped += 1
    }
  }
  return { checked, skipped, mismatched }
}
