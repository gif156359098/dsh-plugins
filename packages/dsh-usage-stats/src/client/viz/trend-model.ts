// 趋势图的取数（纯函数，与渲染分开以便直接测）。
//
// 文件名带 `-model` 后缀是必须的：同级若有 `trend.ts` 与 `trend.tsx`，
// `import ... from './trend'` 会解析到 **.ts**，组件文件被静默跳过
// （症状：React 报 "Element type is invalid ... got: undefined"）。
//
// 口径说明（与 P3 计划的偏差）：计划原写「按模型堆叠」，但 QueryResult 的
// `daily` 是按天聚合的、`byModel` 是全区间聚合的，**没有"某天某模型"这一层**，
// 堆不起来。改用数据本来就支持的两种切法：
//   - tokens 口径 → 按 token 类型堆叠（输入 / 缓存命中 / 输出 / 推理）
//   - cost 口径   → 按峰谷堆叠（高峰 / 闲时），这本来就是本插件的招牌口径
// 这也是 TokenTracker 的兜底手法（它的「按模型堆叠」取不到时退化成按 token 类型）。
import type { QueryResult } from '../../query'

export type TrendMetric = 'cost' | 'tokens'

export interface TrendSegment {
  key: string
  value: number
}

export interface TrendBucket {
  day: string
  /** 该桶各段之和（用于定高与 tooltip）。 */
  total: number
  segments: TrendSegment[]
}

export function buildTrend(
  daily: readonly QueryResult['daily'][number][],
  metric: TrendMetric,
): TrendBucket[] {
  return daily.map((row) => {
    const segments: TrendSegment[] =
      metric === 'cost'
        ? [
            { key: 'peak', value: row.costPeak },
            { key: 'off', value: row.costOff },
          ]
        : [
            { key: 'input', value: row.input },
            { key: 'cache', value: row.cacheRead },
            { key: 'output', value: row.output },
            { key: 'reasoning', value: row.reasoning },
          ]
    // 空段不渲染（否则堆叠里会出现高度 0 的幽灵段，tooltip 也跟着脏）
    const kept = segments.filter((s) => s.value > 0)
    const total = segments.reduce((a, s) => a + s.value, 0)
    return { day: row.day, total, segments: kept }
  })
}

/**
 * 按小时取数（range=today 用）。日粒度在"今日"下只有一根柱 —— 48px 宽的一根柱子摆在
 * 一整行空白里，看着像图表坏了；小时粒度才有 24 根，形状才出来。
 */
export function buildTrendHourly(
  hourly: readonly QueryResult['hourly'][number][],
  metric: TrendMetric,
): TrendBucket[] {
  return hourly.map((row) => {
    // 版本错配兜底：client 半热更、host 半要重启，中间这段时间宿主发来的 hourly
    // 没有分量字段（P4 才补的）。此时退回峰谷分段，而不是画一排空柱让人以为图表坏了。
    const hasComponents = typeof row.input === 'number'
    const segments: TrendSegment[] =
      metric === 'cost'
        ? [
            { key: 'peak', value: row.costPeak },
            { key: 'off', value: row.costOff },
          ]
        : hasComponents
          ? [
              { key: 'input', value: row.input },
              { key: 'cache', value: row.cacheRead },
              { key: 'output', value: row.output },
              { key: 'reasoning', value: row.reasoning },
            ]
          : // 宿主没有分量字段：退回 token 峰谷（**不是** costPeak —— 口径必须跟着 metric 走）
            [
              { key: 'peak', value: row.tokenPeak },
              { key: 'off', value: row.tokenOff },
            ]
    const kept = segments.filter((s) => s.value > 0)
    return {
      day: String(row.hour).padStart(2, '0'),
      total: segments.reduce((a, s) => a + s.value, 0),
      segments: kept,
    }
  })
}

/** 全图最大值（定高用）。全 0 时返回 0，调用方据此退化，不要除以它。 */
export function maxTotal(buckets: readonly TrendBucket[]): number {
  let max = 0
  for (const b of buckets) if (b.total > max) max = b.total
  return max
}

/**
 * 段高占比（0..1）。max 为 0（全空数据）时返回 0 —— **不产生 NaN**，
 * 否则 style 里的百分比会渲染成 "NaN%" 让整根柱消失。
 */
export function segmentRatio(value: number, max: number): number {
  if (!Number.isFinite(max) || max <= 0) return 0
  const r = value / max
  return Number.isFinite(r) ? Math.max(0, Math.min(1, r)) : 0
}
