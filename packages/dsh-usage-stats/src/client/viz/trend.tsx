import type { ReactNode } from 'react'
import { fmtTokens, formatYuan, type TokenUnit } from '../format'
import { maxTotal, segmentRatio, type TrendBucket, type TrendMetric } from './trend-model'
import styles from './trend.module.css'

export interface TrendChartProps {
  buckets: readonly TrendBucket[]
  metric: TrendMetric
  unit: TokenUnit
  /** 标题行右侧的操作区（如口径/单位切换）——控件紧贴它控制的东西，不浮在两段之间。 */
  controls?: ReactNode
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

/** X 轴刻度：均匀取至多 6 个位置，避免 24 根柱挤满标签。 */
function ticksOf(buckets: readonly TrendBucket[]): string[] {
  if (buckets.length === 0) return []
  const want = Math.min(6, buckets.length)
  const out: string[] = []
  for (let i = 0; i < want; i++) {
    const idx = Math.round((i * (buckets.length - 1)) / Math.max(1, want - 1))
    out.push(buckets[idx].day)
  }
  return out
}

/**
 * 手写堆叠柱趋势图（零依赖，替代 recharts）。
 *
 * 图表解剖：**Y 轴数值**（0 / 半程 / 峰值）+ 网格线 + 基线 + X 轴刻度 + 卡片标题行。
 * Y 轴数值是这一版补的 —— 之前只有三条悬空的虚线，没有任何量度，柱子多高全靠猜。
 * X 轴与绘图区共用同一个 flex 容器，保证刻度与柱列严格同宽对齐。
 *
 * `data-usage-trend` / `data-trend-bar` / `data-trend-seg` 是稳定 DOM 契约。
 * a11y：除色相外还有逐柱 `title`（精确值）与 `aria-label`（峰值摘要），不靠颜色单独传意。
 */
export function TrendChart({ buckets, metric, unit, controls, t }: TrendChartProps): JSX.Element {
  const max = maxTotal(buckets)
  const fmt = (v: number): string => (metric === 'cost' ? formatYuan(v) : fmtTokens(v, unit))
  const segLabel = (key: string): string => t('usage-stats.trend.seg.' + key)
  const peak = buckets.reduce<TrendBucket | null>(
    (a, b) => (a === null || b.total > a.total ? b : a),
    null,
  )

  return (
    <section className={styles.card} data-usage-trend="">
      <header className={styles.head}>
        <h3 className={styles.title}>{t('usage-stats.trend.title')}</h3>
        <div className={styles.headRight}>
          {max > 0 && peak !== null && (
            <span className={styles.peak} data-trend-peak="">
              {t('usage-stats.trend.peak') + ' ' + fmt(max) + ' · ' + peak.day}
            </span>
          )}
          {controls}
        </div>
      </header>

      {buckets.length === 0 ? (
        <p role="status" className={styles.empty} data-trend-empty="">
          {t('usage-stats.trend.empty')}
        </p>
      ) : (
        <div className={styles.plot}>
          {/* Y 轴数值：与网格线同一组 0 / 50% / 100% 位置 */}
          <div className={styles.yAxis} aria-hidden="true">
            <span>{fmt(max)}</span>
            <span>{max > 0 ? fmt(max / 2) : ''}</span>
            <span>0</span>
          </div>
          <div className={styles.plotArea}>
            <div className={styles.chartWrap}>
              <div className={styles.grid} aria-hidden="true">
                <i />
                <i />
                <i />
              </div>
              <div
                className={styles.chart}
                role="img"
                aria-label={t('usage-stats.trend.title') + ' ' + fmt(max)}
              >
                {buckets.map((b) => (
                  <div
                    key={b.day}
                    className={styles.col + (b.segments.length === 0 ? ' ' + styles.colEmpty : '')}
                    data-trend-bar={b.day}
                    title={
                      b.day +
                      '\n' +
                      fmt(b.total) +
                      (b.segments.length > 0
                        ? '\n' +
                          b.segments.map((s) => segLabel(s.key) + ' ' + fmt(s.value)).join('\n')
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
            </div>
            <div className={styles.axis} aria-hidden="true">
              {ticksOf(buckets).map((label, i) => (
                <span key={label + String(i)}>{label}</span>
              ))}
            </div>
          </div>
        </div>
      )}
    </section>
  )
}
