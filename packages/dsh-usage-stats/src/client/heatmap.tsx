import { memo, useMemo } from 'react'
import type { ChartMetric, TokenUnit } from './format'
import { fmtTokens, formatYuan } from './format'
import type { UsageDayRow } from './usage-api'
import styles from './dashboard.module.css'

const DAY_MS = 86_400_000

/**
 * 热力图窗口：26 周（182 天，约半年）——ZCode 客户端的主流形态：一天一个方块，
 * 列数足够多，格子铺满容器宽度时尺寸才协调（30 天仅 5-6 列，铺满会变成巨块）。
 * 导出供测试引用。
 */
export const HEATMAP_WINDOW_DAYS = 26 * 7

function localDayKey(time: number): string {
  const d = new Date(time)
  const mm = String(d.getMonth() + 1).padStart(2, '0')
  const dd = String(d.getDate()).padStart(2, '0')
  return d.getFullYear() + '-' + mm + '-' + dd
}

function startOfDay(time: number): number {
  const d = new Date(time)
  return new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime()
}

function parseKey(key: string): { y: number; m: number; d: number } {
  const [y, m, d] = key.split('-').map(Number)
  return { y, m, d }
}

/** 某日星期几（0 = 周日），与 Date#getDay 一致。 */
function weekdayOf(key: string): number {
  const { y, m, d } = parseKey(key)
  return new Date(y, m - 1, d).getDay()
}

export interface HeatCell {
  /** YYYY-MM-DD */
  date: string
  /** 当日指标原始值（无记录为 0） */
  value: number
  /** 0-4 档，按窗口内最大值归一化 */
  level: number
  today: boolean
  /** 是否落在最近 26 周窗口内（窗口外为周对齐占位） */
  inWindow: boolean
}

export interface HeatmapData {
  /** weeks[c][r]：第 c 列第 r 行（r=0 为周一） */
  weeks: HeatCell[][]
  /** 每列顶部月份（YYYY-MM）；与前列同月时为 null */
  monthLabels: Array<string | null>
  /** 窗口内最大值（全 0 时为 0） */
  max: number
}

/**
 * 构建最近 26 周（HEATMAP_WINDOW_DAYS 天）的 GitHub 风格热力图数据：
 * 7 行（周一~周日）× 若干列（周），首列从窗口起始日所在周的周一对齐，
 * 尾列覆盖今天所在周。
 */
export function buildHeatmap(daily: UsageDayRow[], now: number, metric: ChartMetric): HeatmapData {
  const todayKey = localDayKey(now)
  const startKey = localDayKey(startOfDay(now) - (HEATMAP_WINDOW_DAYS - 1) * DAY_MS)
  const byDay = new Map<string, UsageDayRow>()
  for (const row of daily) byDay.set(row.day, row)

  const valueOf = (day: string): number => {
    const row = byDay.get(day)
    if (row === undefined) return 0
    return metric === 'cost' ? row.costPeak + row.costOff : row.tokens
  }

  const todayMs = startOfDay(now)
  const monday =
    todayMs - (HEATMAP_WINDOW_DAYS - 1) * DAY_MS - ((weekdayOf(startKey) + 6) % 7) * DAY_MS
  const weeks: HeatCell[][] = []
  const monthLabels: Array<string | null> = []
  // 必须拿"上一个非空月份"比，不能拿 monthLabels 的最后一项比 ——
  // 最后一项在重复列上是 null，'2026-03' === null 为假，会把同一个月份每隔一列重推一次
  // （症状：热力图顶部出现「4月 4月 5月 5月 …」，截图实测踩到）。
  let lastMonth = ''
  for (let cursor = monday; cursor <= todayMs; cursor += 7 * DAY_MS) {
    const col: HeatCell[] = []
    for (let r = 0; r < 7; r++) {
      const date = localDayKey(cursor + r * DAY_MS)
      col.push({
        date,
        value: 0,
        level: 0,
        today: date === todayKey,
        inWindow: date >= startKey && date <= todayKey,
      })
    }
    weeks.push(col)
    const month = col[0].date.slice(0, 7)
    monthLabels.push(month === lastMonth ? null : month)
    lastMonth = month
  }

  let max = 0
  for (const col of weeks) for (const c of col) if (c.inWindow) max = Math.max(max, valueOf(c.date))
  for (const col of weeks)
    for (const c of col) {
      c.value = valueOf(c.date)
      c.level = levelOf(c.value, max)
    }
  return { weeks, monthLabels, max }
}

function levelOf(value: number, max: number): number {
  if (value <= 0 || max <= 0) return 0
  const ratio = value / max
  if (ratio <= 0.25) return 1
  if (ratio <= 0.5) return 2
  if (ratio <= 0.75) return 3
  return 4
}

export interface HeatmapProps {
  /** 与 client/index.ts 的 bound t 一致：支持 {params} 插值（heatmap.summary 使用）。 */
  t: (key: string, params?: Record<string, unknown>) => string
  daily: UsageDayRow[]
  metric: ChartMetric
  unit: TokenUnit
  /** 测试注入用；默认 Date.now */
  now?: () => number
}

// memo：props（t/daily/metric/unit）不变时跳过重渲染，与仪表盘其余区块一致
export const Heatmap = memo(function Heatmap(props: HeatmapProps): JSX.Element {
  const { t, daily, metric, unit } = props
  const now = props.now ?? (() => Date.now())
  const data = useMemo(() => buildHeatmap(daily, now(), metric), [daily, now, metric])

  const tip = (c: HeatCell): string => {
    const v = metric === 'cost' ? formatYuan(c.value) : fmtTokens(c.value, unit)
    return c.date + ' · ' + v
  }
  const monthLabel = (label: string | null): string => {
    if (label === null) return ''
    const { y, m } = parseKey(label + '-01')
    return new Date(y, m - 1, 1).toLocaleString(undefined, { month: 'short' })
  }
  // 图例数值化：颜色档对应窗口内 0 ~ 峰值 的数值范围（max=0 时显示 '0'）
  const rangeText =
    data.max > 0 ? `0–${metric === 'cost' ? formatYuan(data.max) : fmtTokens(data.max, unit)}` : '0'
  // 单一焦点 + 读屏摘要：182 格逐个可聚焦/逐格朗读是噪音，容器承载整块语义
  const cells = data.weeks.flat()
  let firstIn: string | undefined
  let lastIn: string | undefined
  for (const c of cells) {
    if (!c.inWindow) continue
    firstIn = firstIn ?? c.date
    lastIn = c.date
  }
  const sumLabel = t('usage-stats.heatmap.summary', {
    from: firstIn ?? '',
    to: lastIn ?? '',
    max: metric === 'cost' ? formatYuan(data.max) : fmtTokens(data.max, unit),
  })

  return (
    <section className={styles.heatmap}>
      <div className={styles.heatmapHead}>
        <h2 className={styles.heatmapTitle}>{t('usage-stats.heatmap.title')}</h2>
        {data.max === 0 && (
          <span className={styles.heatmapEmpty}>{t('usage-stats.heatmap.empty')}</span>
        )}
        <div className={styles.legend} aria-hidden={true}>
          <span>{t('usage-stats.heatmap.less')}</span>
          <i className={`${styles.legendCell} ${styles.l1}`} />
          <i className={`${styles.legendCell} ${styles.l2}`} />
          <i className={`${styles.legendCell} ${styles.l3}`} />
          <i className={`${styles.legendCell} ${styles.l4}`} />
          <span>{t('usage-stats.heatmap.more')}</span>
          <span className={styles.legendRange}>{rangeText}</span>
        </div>
      </div>
      <div
        className={styles.heatmapGrid}
        role="group"
        tabIndex={0}
        aria-label={sumLabel}
        style={{
          // 列宽 minmax(12px, 1fr)：铺满网格，由 CSS max-width 封顶（约 22px/格）；
          // 窄窗口下列自动收缩，最小 12px
          gridTemplateColumns: `auto repeat(${data.weeks.length}, minmax(12px, 1fr))`,
        }}
      >
        {data.weeks.map((col, ci) => {
          // 只在月份变化的那一列出标签，并跨满该月的各列（GitHub 式）。
          // 原来是无条件每列都渲染、靠 span 2 硬撑，重复月份照样上屏。
          const label = data.monthLabels[ci]
          if (label === null) return null
          let span = 1
          while (ci + span < data.monthLabels.length && data.monthLabels[ci + span] === null) {
            span++
          }
          return (
            <span
              key={'m' + ci}
              className={styles.monthLabel}
              style={{ gridColumn: `${ci + 2} / span ${span}`, gridRow: 1 }}
            >
              {monthLabel(label)}
            </span>
          )
        })}
        {['mon', 'wed', 'fri'].map((k, i) => (
          <span
            key={'w' + k}
            className={styles.dayLabel}
            style={{ gridColumn: 1, gridRow: i * 2 + 2 }}
          >
            {t('usage-stats.heatmap.' + k)}
          </span>
        ))}
        {data.weeks.map((col, ci) =>
          col.map((cell, ri) => (
            <span
              key={cell.date}
              className={
                styles.cell +
                (cell.inWindow ? ' ' + styles['l' + cell.level] : '') +
                (cell.today ? ' ' + styles.today : '')
              }
              style={{ gridColumn: ci + 2, gridRow: ri + 2 }}
              title={cell.inWindow ? tip(cell) : undefined}
              aria-current={cell.today ? 'date' : undefined}
            />
          )),
        )}
      </div>
    </section>
  )
})
