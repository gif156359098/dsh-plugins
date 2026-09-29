import type { QueryResult } from '../query'

export type SessionDetail = {
  id: string
  meta: unknown
  rows: Array<{ time: number; provider: string; model: string; tokens?: number; cost?: number }>
  total: number
}

/**
 * 单会话明细（spec §9：绝不把 raw stream 送到 HTTP，宿主已按 limit 夹到 2000 行）。
 * 失败一律返回 null —— 展开详情是**附加信息**，它拉不到不能让整页报错。
 * 信封与 config-api.ts 同款 { ok, value | error }。
 */
export async function fetchSessionDetail(
  id: string,
  limit = 2000,
  fetchImpl: typeof fetch = fetch,
): Promise<SessionDetail | null> {
  try {
    const res = await fetchImpl(
      '/usage-stats/session-detail?id=' + encodeURIComponent(id) + '&limit=' + String(limit),
    )
    if (!res.ok) return null
    const body: unknown = await res.json()
    if (typeof body !== 'object' || body === null) return null
    const b = body as { ok?: unknown; value?: unknown }
    if (b.ok !== true || typeof b.value !== 'object' || b.value === null) return null
    return b.value as SessionDetail
  } catch {
    return null
  }
}

/** 把明细行折成 24 个小时桶（复用主趋势图的渲染）。 */
export function hourlyBucketsFrom(
  rows: ReadonlyArray<{ time: number; tokens?: number }>,
): Array<{ day: string; total: number; segments: Array<{ key: string; value: number }> }> {
  const buckets = Array.from({ length: 24 }, (_, h) => ({
    day: String(h).padStart(2, '0'),
    total: 0,
    segments: [] as Array<{ key: string; value: number }>,
  }))
  for (const r of rows) {
    const h = new Date(r.time).getHours()
    if (!Number.isInteger(h) || h < 0 || h > 23) continue
    const v = typeof r.tokens === 'number' && Number.isFinite(r.tokens) ? r.tokens : 0
    buckets[h].total += v
  }
  for (const b of buckets) {
    if (b.total > 0) b.segments = [{ key: 'input', value: b.total }]
  }
  return buckets
}

export type { QueryResult }
