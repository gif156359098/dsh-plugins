import { fmtTokens, formatYuan, type TokenUnit } from '../format'
import { maxTotal, segmentRatio, type TrendBucket, type TrendMetric } from './trend-model'
import styles from './trend.module.css'

export interface TrendChartProps {
  buckets: readonly TrendBucket[]
  metric: TrendMetric
  unit: TokenUnit
  t: (key: string) => string
}

/** 段键 → CSS 变量名（色值集中在 theme.css，不散落）。 */
const SEG_VAR: Record<string, string> = {
  input: '--tt-seg-input',
  cache: '--tt-seg-cache',
  output: '--tt-seg-output',
  reasoning: '--tt-seg-reasoning',
  peak: '--tt-seg-peak',
  off: '--tt-seg-off',
}

/**
 * 手写堆叠柱趋势图（零依赖，替代 recharts）。
 *
 * 每根柱是 `flex-direction: column-reverse` 的一列，段高 = 该段占全图最大值的比例；
 * 段高之和自然等于"该桶总量占最大值的比例"，所以不需要额外的外层定高。
 * `data-trend-bar` / `data-trend-seg` 是稳定 DOM 契约（探针按它们定位）。
 */
export function TrendChart({ buckets, metric, unit, t }: TrendChartProps): JSX.Element {
  const max = maxTotal(buckets)
  const fmt = (v: number): string => (metric === 'cost' ? formatYuan(v) : fmtTokens(v, unit))
  const segLabel = (key: string): string => t('usage-stats.trend.seg.' + key)

  // data-usage-trend：稳定 DOM 契约（类名是 CSS Modules 哈希），探针与测试按它定位。
  // 空数据也必须走同一个根节点 —— early-return 一个不带契约的 div 会让
  // "图还在不在"这类断言在空态下假红（实测踩到）。
  if (buckets.length === 0) {
    return (
      <div data-usage-trend="">
        <div className={styles.empty} data-trend-empty="" />
      </div>
    )
  }

  return (
    <div data-usage-trend="">
      <div className={styles.chart} role="img" aria-label={t('usage-stats.trend.title')}>
        {buckets.map((b) => (
          <div
            key={b.day}
            className={styles.col}
            data-trend-bar={b.day}
            title={
              b.day +
              '\n' +
              fmt(b.total) +
              (b.segments.length > 0
                ? '\n' + b.segments.map((s) => segLabel(s.key) + ' ' + fmt(s.value)).join('\n')
                : '')
            }
          >
            {b.segments.map((s) => (
              <div
                key={s.key}
                className={styles.seg}
                data-trend-seg={s.key}
                style={{
                  height: segmentRatio(s.value, max) * 100 + '%',
                  background: 'var(' + SEG_VAR[s.key] + ')',
                }}
              />
            ))}
          </div>
        ))}
      </div>
      <div className={styles.axis}>
        <span>{buckets[0].day}</span>
        <span>{buckets[buckets.length - 1].day}</span>
      </div>
    </div>
  )
}
