import {
  Bar,
  BarChart,
  CartesianGrid,
  Line,
  LineChart,
  ReferenceArea,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts'
import type { TooltipContentProps } from 'recharts'
import type { UsageDayRow, UsageHourRow } from './usage-api'
import styles from './charts.module.css'

export type ChartMetric = 'cost' | 'tokens'
export type TokenUnit = 'km' | 'cn'
export type ChartType = 'bar' | 'line'

export function formatTokens(n: number): string {
  if (n >= 1_000_000) {
    const m = n / 1_000_000
    return (Math.round(m * 100) / 100).toString() + 'M'
  }
  if (n >= 1000) {
    const k = n / 1000
    return (Math.round(k * 10) / 10).toString() + 'K'
  }
  return String(n)
}

export function formatYuan(n: number): string {
  return '¥' + n.toFixed(2)
}

/** Token 中文单位：≥1亿 → X.XX亿；≥1万 → X.XX万；<1万 → 原样数字。 */
export function formatTokensCn(n: number): string {
  if (n >= 1e8) return trimOne(n / 1e8) + '亿'
  if (n >= 1e4) return trimOne(n / 1e4) + '万'
  return String(n)
}

function trimOne(v: number): string {
  const r = Math.round(v * 10) / 10
  return Number.isInteger(r) ? String(r) : r.toFixed(1)
}

/** 侧边栏紧凑金额：<1万 两位小数；≥1万 万单位一位小数；≥1亿 亿单位一位小数。 */
export function formatCompactYuan(n: number): string {
  if (n >= 1e8) return '¥' + trimOne(n / 1e8) + '亿'
  if (n >= 1e4) return '¥' + trimOne(n / 1e4) + '万'
  return '¥' + n.toFixed(2)
}

/** Token 显示格式化，跟随单位模式：cn → 万/亿；km → K/M。 */
export function fmtTokens(n: number, unit: TokenUnit): string {
  return unit === 'cn' ? formatTokensCn(n) : formatTokens(n)
}

// 颜色统一收敛到 dashboard 的 --ust-* 变量（浅色基准 + body[data-ds-dark-theme]
// 暗色覆盖均只在 dashboard.module.css 定义），图表/胶囊/热力图/网格同源同改。
const PEAK_FILL = 'var(--ust-peak)'
const OFF_FILL = 'var(--ust-off)'
const PEAK_STRIP = 'var(--ust-peak-strip)'
const TICK_FILL = 'var(--ust-tick)'
const GRID_STROKE = 'var(--ust-grid)'
const AXIS_STROKE = 'var(--ust-axis)'

interface CostTipRow {
  dataKey?: string | number
  value?: number | string | Array<number | string>
  name?: string
  payload?: {
    hour?: number
    day?: string
    tokens?: number
    costPeak?: number
    costOff?: number
    tokenPeak?: number
    tokenOff?: number
  }
}

interface CostTipProps {
  active?: boolean
  label?: string | number
  payload?: CostTipRow[]
  t: (key: string) => string
  metric: ChartMetric
  unit: TokenUnit
}

/** 悬浮提示：时段/日期 + 高峰/闲时 + 合计 + 另一指标对照行。 */
function CostTooltip(props: CostTipProps): JSX.Element | null {
  const { active, label, payload, t, metric, unit } = props
  if (!active || payload === undefined || payload.length === 0) return null
  const rows = payload.filter((r) => typeof r.value === 'number')
  const total = rows.reduce((s, r) => s + (r.value as number), 0)
  const first = rows[0]
  const tokens = first?.payload?.tokens
  const when = typeof label === 'number' ? label + ':00' : String(label ?? '')
  const fmt = metric === 'tokens' ? (v: number) => fmtTokens(v, unit) : formatYuan
  return (
    <div className={styles.tooltip}>
      <div className={styles.tooltipTitle}>{when}</div>
      {rows.map((r) => (
        <div key={String(r.dataKey)} className={styles.tooltipRow}>
          <span
            className={styles.tooltipDot}
            style={{
              background:
                r.dataKey === 'costPeak' || r.dataKey === 'tokenPeak' ? PEAK_FILL : OFF_FILL,
            }}
          />
          <span>{r.name ?? ''}</span>
          <span className={styles.tooltipVal}>{fmt(r.value as number)}</span>
        </div>
      ))}
      <div className={styles.tooltipTotal}>
        <span>{metric === 'tokens' ? t('usage-stats.tokens') : t('usage-stats.cost.total')}</span>
        <span>{fmt(total)}</span>
      </div>
      {typeof tokens === 'number' && (
        <div className={styles.tooltipTokens}>
          {metric === 'tokens'
            ? t('usage-stats.cost.total') +
              ' ' +
              formatYuan((first?.payload?.costPeak ?? 0) + (first?.payload?.costOff ?? 0))
            : t('usage-stats.tokens') + ' ' + fmtTokens(tokens, unit)}
        </div>
      )}
    </div>
  )
}

function renderTooltip(t: (key: string) => string, metric: ChartMetric, unit: TokenUnit) {
  // 参数用 recharts 默认泛型（ValueType/NameType），与 <Tooltip content> 的 ContentType 精确匹配；
  // 内部再窄化为 CostTipProps（旧 jsx() 写法因 props: unknown 绕过了该检查）
  return (props: TooltipContentProps) => (
    <CostTooltip {...(props as unknown as CostTipProps)} t={t} metric={metric} unit={unit} />
  )
}

/** 图例：高峰/闲时色点，悬浮在图表右上角（与 tooltip 同款浮层样式）。 */
function ChartLegend(props: { t: (key: string) => string }): JSX.Element {
  const { t } = props
  return (
    <div className={styles.legend} aria-hidden="true">
      <span className={styles.legendItem}>
        <i className={styles.legendDot} style={{ background: PEAK_FILL }} />
        {t('usage-stats.peak')}
      </span>
      <span className={styles.legendItem}>
        <i className={styles.legendDot} style={{ background: OFF_FILL }} />
        {t('usage-stats.off')}
      </span>
    </div>
  )
}

export function HourlyBars(props: {
  rows: UsageHourRow[]
  windows: Array<[number, number]>
  t: (key: string) => string
  metric: ChartMetric
  unit: TokenUnit
}): JSX.Element {
  const { rows, windows, t, metric, unit } = props
  const yFmt =
    metric === 'tokens' ? (v: number) => fmtTokens(v, unit) : (v: number) => formatCompactYuan(v)
  return (
    <div className={styles.chart} role="img" aria-label={t('usage-stats.chart.hourlyTitle')}>
      <ChartLegend t={t} />
      <ResponsiveContainer
        width="100%"
        height="100%"
        // jsdom/首帧无 ResizeObserver 时的初始尺寸
        initialDimension={{ width: 720, height: 220 }}
      >
        <BarChart data={rows} margin={{ top: 4, right: 4, left: 0, bottom: 0 }}>
          {windows.map(([s, e]) => (
            <ReferenceArea
              key={'peak-' + s + '-' + e}
              x1={s}
              x2={e}
              fill={PEAK_STRIP}
              ifOverflow="visible"
            />
          ))}
          <CartesianGrid vertical={false} stroke={GRID_STROKE} />
          <XAxis
            dataKey="hour"
            tickLine={false}
            axisLine={{ stroke: AXIS_STROKE }}
            tick={{ fontSize: 11, fill: TICK_FILL }}
            tickFormatter={(h: number) => h + ':00'}
            interval="preserveStartEnd"
          />
          <YAxis
            tickLine={false}
            axisLine={false}
            width={metric === 'tokens' ? 56 : 48}
            tick={{ fontSize: 11, fill: TICK_FILL }}
            tickFormatter={yFmt}
          />
          <Tooltip
            content={renderTooltip(t, metric, unit)}
            cursor={{ fill: 'var(--ust-cursor)' }}
          />
          <Bar
            dataKey={metric === 'tokens' ? 'tokenPeak' : 'costPeak'}
            stackId="cost"
            fill={PEAK_FILL}
            maxBarSize={22}
            name={t('usage-stats.peak')}
          />
          <Bar
            dataKey={metric === 'tokens' ? 'tokenOff' : 'costOff'}
            stackId="cost"
            fill={OFF_FILL}
            maxBarSize={22}
            radius={[3, 3, 0, 0]}
            name={t('usage-stats.off')}
          />
        </BarChart>
      </ResponsiveContainer>
    </div>
  )
}

export function DailyBars(props: {
  rows: UsageDayRow[]
  t: (key: string) => string
  metric: ChartMetric
  unit: TokenUnit
}): JSX.Element {
  const { rows, t, metric, unit } = props
  const yFmt =
    metric === 'tokens' ? (v: number) => fmtTokens(v, unit) : (v: number) => formatCompactYuan(v)
  return (
    <div className={styles.chart} role="img" aria-label={t('usage-stats.chart.dailyTitle')}>
      <ChartLegend t={t} />
      <ResponsiveContainer
        width="100%"
        height="100%"
        initialDimension={{ width: 720, height: 220 }}
      >
        <BarChart data={rows} margin={{ top: 4, right: 4, left: 0, bottom: 0 }}>
          <CartesianGrid vertical={false} stroke={GRID_STROKE} />
          <XAxis
            dataKey="day"
            tickLine={false}
            axisLine={{ stroke: AXIS_STROKE }}
            tick={{ fontSize: 11, fill: TICK_FILL }}
            tickFormatter={(day: string) => day.slice(5)}
            interval="preserveStartEnd"
          />
          <YAxis
            tickLine={false}
            axisLine={false}
            width={metric === 'tokens' ? 56 : 48}
            tick={{ fontSize: 11, fill: TICK_FILL }}
            tickFormatter={yFmt}
          />
          <Tooltip
            content={renderTooltip(t, metric, unit)}
            cursor={{ fill: 'var(--ust-cursor)' }}
          />
          <Bar
            dataKey={metric === 'tokens' ? 'tokenPeak' : 'costPeak'}
            stackId="cost"
            fill={PEAK_FILL}
            maxBarSize={28}
            name={t('usage-stats.peak')}
          />
          <Bar
            dataKey={metric === 'tokens' ? 'tokenOff' : 'costOff'}
            stackId="cost"
            fill={OFF_FILL}
            maxBarSize={28}
            radius={[3, 3, 0, 0]}
            name={t('usage-stats.off')}
          />
        </BarChart>
      </ResponsiveContainer>
    </div>
  )
}

/** 折线图：高峰主色实线 + 闲时半透明淡线（颜色语义与柱状图一致）。 */
export function HourlyLines(props: {
  rows: UsageHourRow[]
  windows: Array<[number, number]>
  t: (key: string) => string
  metric: ChartMetric
  unit: TokenUnit
}): JSX.Element {
  const { rows, windows, t, metric, unit } = props
  const yFmt =
    metric === 'tokens' ? (v: number) => fmtTokens(v, unit) : (v: number) => formatCompactYuan(v)
  return (
    <div className={styles.chart} role="img" aria-label={t('usage-stats.chart.hourlyTitle')}>
      <ChartLegend t={t} />
      <ResponsiveContainer
        width="100%"
        height="100%"
        initialDimension={{ width: 720, height: 220 }}
      >
        <LineChart data={rows} margin={{ top: 4, right: 4, left: 0, bottom: 0 }}>
          {windows.map(([s, e]) => (
            <ReferenceArea
              key={'peak-' + s + '-' + e}
              x1={s}
              x2={e}
              fill={PEAK_STRIP}
              ifOverflow="visible"
            />
          ))}
          <CartesianGrid vertical={false} stroke={GRID_STROKE} />
          <XAxis
            dataKey="hour"
            tickLine={false}
            axisLine={{ stroke: AXIS_STROKE }}
            tick={{ fontSize: 11, fill: TICK_FILL }}
            tickFormatter={(h: number) => h + ':00'}
            interval="preserveStartEnd"
          />
          <YAxis
            tickLine={false}
            axisLine={false}
            width={metric === 'tokens' ? 56 : 48}
            tick={{ fontSize: 11, fill: TICK_FILL }}
            tickFormatter={yFmt}
          />
          <Tooltip
            content={renderTooltip(t, metric, unit)}
            cursor={{ stroke: 'var(--ust-cursor-line)' }}
          />
          <Line
            type="monotone"
            dataKey={metric === 'tokens' ? 'tokenPeak' : 'costPeak'}
            stroke={PEAK_FILL}
            strokeWidth={2}
            dot={false}
            activeDot={{ r: 3 }}
            name={t('usage-stats.peak')}
          />
          <Line
            type="monotone"
            dataKey={metric === 'tokens' ? 'tokenOff' : 'costOff'}
            stroke={OFF_FILL}
            strokeWidth={2}
            dot={false}
            activeDot={{ r: 3 }}
            name={t('usage-stats.off')}
          />
        </LineChart>
      </ResponsiveContainer>
    </div>
  )
}

export function DailyLines(props: {
  rows: UsageDayRow[]
  t: (key: string) => string
  metric: ChartMetric
  unit: TokenUnit
}): JSX.Element {
  const { rows, t, metric, unit } = props
  const yFmt =
    metric === 'tokens' ? (v: number) => fmtTokens(v, unit) : (v: number) => formatCompactYuan(v)
  return (
    <div className={styles.chart} role="img" aria-label={t('usage-stats.chart.dailyTitle')}>
      <ChartLegend t={t} />
      <ResponsiveContainer
        width="100%"
        height="100%"
        initialDimension={{ width: 720, height: 220 }}
      >
        <LineChart data={rows} margin={{ top: 4, right: 4, left: 0, bottom: 0 }}>
          <CartesianGrid vertical={false} stroke={GRID_STROKE} />
          <XAxis
            dataKey="day"
            tickLine={false}
            axisLine={{ stroke: AXIS_STROKE }}
            tick={{ fontSize: 11, fill: TICK_FILL }}
            tickFormatter={(day: string) => day.slice(5)}
            interval="preserveStartEnd"
          />
          <YAxis
            tickLine={false}
            axisLine={false}
            width={metric === 'tokens' ? 56 : 48}
            tick={{ fontSize: 11, fill: TICK_FILL }}
            tickFormatter={yFmt}
          />
          <Tooltip
            content={renderTooltip(t, metric, unit)}
            cursor={{ stroke: 'var(--ust-cursor-line)' }}
          />
          <Line
            type="monotone"
            dataKey={metric === 'tokens' ? 'tokenPeak' : 'costPeak'}
            stroke={PEAK_FILL}
            strokeWidth={2}
            dot={false}
            activeDot={{ r: 3 }}
            name={t('usage-stats.peak')}
          />
          <Line
            type="monotone"
            dataKey={metric === 'tokens' ? 'tokenOff' : 'costOff'}
            stroke={OFF_FILL}
            strokeWidth={2}
            dot={false}
            activeDot={{ r: 3 }}
            name={t('usage-stats.off')}
          />
        </LineChart>
      </ResponsiveContainer>
    </div>
  )
}
