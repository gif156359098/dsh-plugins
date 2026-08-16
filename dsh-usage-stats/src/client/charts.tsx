import { jsx, jsxs } from "react/jsx-runtime"
import { Bar, BarChart, CartesianGrid, Line, LineChart, ReferenceArea, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts"
import type { TooltipContentProps } from "recharts"
import type { UsageDayRow, UsageHourRow } from "./usage-api"

export type ChartMetric = "cost" | "tokens"
export type TokenUnit = "km" | "cn"
export type ChartType = "bar" | "line"

export function formatTokens(n: number): string {
  if (n >= 1_000_000) {
    const m = n / 1_000_000
    return (Math.round(m * 100) / 100).toString() + "M"
  }
  if (n >= 1000) {
    const k = n / 1000
    return (Math.round(k * 10) / 10).toString() + "K"
  }
  return String(n)
}

export function formatYuan(n: number): string {
  return "¥" + n.toFixed(2)
}

/** Token 中文单位：≥1亿 → X.XX亿；≥1万 → X.XX万；<1万 → 原样数字。 */
export function formatTokensCn(n: number): string {
  if (n >= 1e8) return trimOne(n / 1e8) + "亿"
  if (n >= 1e4) return trimOne(n / 1e4) + "万"
  return String(n)
}

function trimOne(v: number): string {
  const r = Math.round(v * 10) / 10
  return Number.isInteger(r) ? String(r) : r.toFixed(1)
}

/** 侧边栏紧凑金额：<1万 两位小数；≥1万 万单位一位小数；≥1亿 亿单位一位小数。 */
export function formatCompactYuan(n: number): string {
  if (n >= 1e8) return "¥" + trimOne(n / 1e8) + "亿"
  if (n >= 1e4) return "¥" + trimOne(n / 1e4) + "万"
  return "¥" + n.toFixed(2)
}

/** Token 显示格式化，跟随单位模式：cn → 万/亿；km → K/M。 */
export function fmtTokens(n: number, unit: TokenUnit): string {
  return unit === "cn" ? formatTokensCn(n) : formatTokens(n)
}

// 官方 design tokens（浅色基准；与既有图表一致，主题联动留作已知后续项）
const PEAK_FILL = "rgb(65,118,230)"
const OFF_FILL = "rgba(65,118,230,0.35)"
const PEAK_STRIP = "rgba(65,118,230,0.07)"
const TICK_FILL = "rgb(129,133,140)"
const GRID_STROKE = "rgba(0,0,0,0.06)"
const AXIS_STROKE = "rgba(0,0,0,0.1)"

interface CostTipRow {
  dataKey?: string | number
  value?: number | string | Array<number | string>
  name?: string
  payload?: { hour?: number; day?: string; tokens?: number; costPeak?: number; costOff?: number; tokenPeak?: number; tokenOff?: number }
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
  const rows = payload.filter((r) => typeof r.value === "number")
  const total = rows.reduce((s, r) => s + (r.value as number), 0)
  const first = rows[0]
  const tokens = first?.payload?.tokens
  const when = typeof label === "number" ? label + ":00" : String(label ?? "")
  const fmt = metric === "tokens" ? (v: number) => fmtTokens(v, unit) : formatYuan
  return jsxs("div", {
    className: "ust-tooltip",
    children: [
      jsx("div", { className: "ust-tooltipTitle", children: when }),
      rows.map((r) =>
        jsxs("div", {
          className: "ust-tooltipRow",
          children: [
            jsx("span", { className: "ust-tooltipDot", style: { background: r.dataKey === "costPeak" || r.dataKey === "tokenPeak" ? PEAK_FILL : OFF_FILL } }),
            jsx("span", { children: r.name ?? "" }),
            jsx("span", { className: "ust-tooltipVal", children: fmt(r.value as number) }),
          ],
        }, String(r.dataKey)),
      ),
      jsxs("div", {
        className: "ust-tooltipTotal",
        children: [
          jsx("span", { children: metric === "tokens" ? t("usage-stats.tokens") : t("usage-stats.cost.total") }),
          jsx("span", { children: fmt(total) }),
        ],
      }),
      typeof tokens === "number" &&
        jsx("div", {
          className: "ust-tooltipTokens",
          children: metric === "tokens"
            ? t("usage-stats.cost.total") + " " + formatYuan((first?.payload?.costPeak ?? 0) + (first?.payload?.costOff ?? 0))
            : t("usage-stats.tokens") + " " + fmtTokens(tokens, unit),
        }),
    ],
  })
}

function renderTooltip(t: (key: string) => string, metric: ChartMetric, unit: TokenUnit) {
  return (props: TooltipContentProps<number, string>) => jsx(CostTooltip, { ...(props as unknown as CostTipProps), t, metric, unit })
}

export function HourlyBars(props: {
  rows: UsageHourRow[]
  windows: Array<[number, number]>
  t: (key: string) => string
  metric: ChartMetric
  unit: TokenUnit
}): JSX.Element {
  const { rows, windows, t, metric, unit } = props
  const yFmt = metric === "tokens" ? (v: number) => fmtTokens(v, unit) : (v: number) => formatCompactYuan(v)
  return jsx("div", {
    className: "ust-chart",
    style: { height: "50vh", minHeight: 220, },
    role: "img",
    "aria-label": t("usage-stats.chart.hourlyTitle"),
    children: jsx(ResponsiveContainer, {
      width: "100%",
      height: "100%",
      // jsdom/首帧无 ResizeObserver 时的初始尺寸
      initialDimension: { width: 720, height: 220 },
      children: jsx(BarChart, {
        data: rows,
        margin: { top: 4, right: 4, left: 0, bottom: 0 },
        children: [
          windows.map(([s, e]) => jsx(ReferenceArea, { x1: s, x2: e, fill: PEAK_STRIP, ifOverflow: "visible" }, "peak-" + s + "-" + e)),
          jsx(CartesianGrid, { vertical: false, stroke: GRID_STROKE }),
          jsx(XAxis, {
            dataKey: "hour",
            tickLine: false,
            axisLine: { stroke: AXIS_STROKE },
            tick: { fontSize: 11, fill: TICK_FILL },
            tickFormatter: (h: number) => h + ":00",
            interval: 0,
          }),
          jsx(YAxis, {
            tickLine: false,
            axisLine: false,
            width: metric === "tokens" ? 56 : 48,
            tick: { fontSize: 11, fill: TICK_FILL },
            tickFormatter: yFmt,
          }),
          jsx(Tooltip, { content: renderTooltip(t, metric, unit), cursor: { fill: "rgba(0,0,0,0.04)" } }),
          jsx(Bar, { dataKey: metric === "tokens" ? "tokenPeak" : "costPeak", stackId: "cost", fill: PEAK_FILL, maxBarSize: 22, name: t("usage-stats.peak") }),
          jsx(Bar, { dataKey: metric === "tokens" ? "tokenOff" : "costOff", stackId: "cost", fill: OFF_FILL, maxBarSize: 22, radius: [3, 3, 0, 0], name: t("usage-stats.off") }),
        ],
      }),
    }),
  })
}

export function DailyBars(props: { rows: UsageDayRow[]; t: (key: string) => string; metric: ChartMetric; unit: TokenUnit }): JSX.Element {
  const { rows, t, metric, unit } = props
  const yFmt = metric === "tokens" ? (v: number) => fmtTokens(v, unit) : (v: number) => formatCompactYuan(v)
  return jsx("div", {
    className: "ust-chart",
    style: { height: "50vh", minHeight: 220, },
    role: "img",
    "aria-label": t("usage-stats.chart.dailyTitle"),
    children: jsx(ResponsiveContainer, {
       width: "100%",
      height: "100%",
      initialDimension: { width: 720, height: 220 },
      children: jsx(BarChart, {
        data: rows,
        margin: { top: 4, right: 4, left: 0, bottom: 0 },
        children: [
          jsx(CartesianGrid, { vertical: false, stroke: GRID_STROKE }),
          jsx(XAxis, {
            dataKey: "day",
            tickLine: false,
            axisLine: { stroke: AXIS_STROKE },
            tick: { fontSize: 11, fill: TICK_FILL },
            tickFormatter: (day: string) => day.slice(5),
            interval: "preserveStartEnd",
          }),
          jsx(YAxis, {
            tickLine: false,
            axisLine: false,
            width: metric === "tokens" ? 56 : 48,
            tick: { fontSize: 11, fill: TICK_FILL },
            tickFormatter: yFmt,
          }),
          jsx(Tooltip, { content: renderTooltip(t, metric, unit), cursor: { fill: "rgba(0,0,0,0.04)" } }),
          jsx(Bar, { dataKey: metric === "tokens" ? "tokenPeak" : "costPeak", stackId: "cost", fill: PEAK_FILL, maxBarSize: 28, name: t("usage-stats.peak") }),
          jsx(Bar, { dataKey: metric === "tokens" ? "tokenOff" : "costOff", stackId: "cost", fill: OFF_FILL, maxBarSize: 28, radius: [3, 3, 0, 0], name: t("usage-stats.off") }),
        ],
      }),
    }),
  })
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
  const yFmt = metric === "tokens" ? (v: number) => fmtTokens(v, unit) : (v: number) => formatCompactYuan(v)
  return jsx("div", {
    className: "ust-chart",
    style: { height: "50vh", minHeight: 220 },
    role: "img",
    "aria-label": t("usage-stats.chart.hourlyTitle"),
    children: jsx(ResponsiveContainer, {
      width: "100%",
      height: "100%",
      initialDimension: { width: 720, height: 220 },
      children: jsx(LineChart, {
        data: rows,
        margin: { top: 4, right: 4, left: 0, bottom: 0 },
        children: [
          windows.map(([s, e]) => jsx(ReferenceArea, { x1: s, x2: e, fill: PEAK_STRIP, ifOverflow: "visible" }, "peak-" + s + "-" + e)),
          jsx(CartesianGrid, { vertical: false, stroke: GRID_STROKE }),
          jsx(XAxis, {
            dataKey: "hour",
            tickLine: false,
            axisLine: { stroke: AXIS_STROKE },
            tick: { fontSize: 11, fill: TICK_FILL },
            tickFormatter: (h: number) => h + ":00",
            interval: 0,
          }),
          jsx(YAxis, {
            tickLine: false,
            axisLine: false,
            width: metric === "tokens" ? 56 : 48,
            tick: { fontSize: 11, fill: TICK_FILL },
            tickFormatter: yFmt,
          }),
          jsx(Tooltip, { content: renderTooltip(t, metric, unit), cursor: { stroke: "rgba(0,0,0,0.15)" } }),
          jsx(Line, { type: "monotone", dataKey: metric === "tokens" ? "tokenPeak" : "costPeak", stroke: PEAK_FILL, strokeWidth: 2, dot: false, activeDot: { r: 3 }, name: t("usage-stats.peak") }),
          jsx(Line, { type: "monotone", dataKey: metric === "tokens" ? "tokenOff" : "costOff", stroke: OFF_FILL, strokeWidth: 2, dot: false, activeDot: { r: 3 }, name: t("usage-stats.off") }),
        ],
      }),
    }),
  })
}

export function DailyLines(props: {
  rows: UsageDayRow[]
  t: (key: string) => string
  metric: ChartMetric
  unit: TokenUnit
}): JSX.Element {
  const { rows, t, metric, unit } = props
  const yFmt = metric === "tokens" ? (v: number) => fmtTokens(v, unit) : (v: number) => formatCompactYuan(v)
  return jsx("div", {
    className: "ust-chart",
    style: { height: "50vh", minHeight: 220 },
    role: "img",
    "aria-label": t("usage-stats.chart.dailyTitle"),
    children: jsx(ResponsiveContainer, {
      width: "100%",
      height: "100%",
      initialDimension: { width: 720, height: 220 },
      children: jsx(LineChart, {
        data: rows,
        margin: { top: 4, right: 4, left: 0, bottom: 0 },
        children: [
          jsx(CartesianGrid, { vertical: false, stroke: GRID_STROKE }),
          jsx(XAxis, {
            dataKey: "day",
            tickLine: false,
            axisLine: { stroke: AXIS_STROKE },
            tick: { fontSize: 11, fill: TICK_FILL },
            tickFormatter: (day: string) => day.slice(5),
            interval: "preserveStartEnd",
          }),
          jsx(YAxis, {
            tickLine: false,
            axisLine: false,
            width: metric === "tokens" ? 56 : 48,
            tick: { fontSize: 11, fill: TICK_FILL },
            tickFormatter: yFmt,
          }),
          jsx(Tooltip, { content: renderTooltip(t, metric, unit), cursor: { stroke: "rgba(0,0,0,0.15)" } }),
          jsx(Line, { type: "monotone", dataKey: metric === "tokens" ? "tokenPeak" : "costPeak", stroke: PEAK_FILL, strokeWidth: 2, dot: false, activeDot: { r: 3 }, name: t("usage-stats.peak") }),
          jsx(Line, { type: "monotone", dataKey: metric === "tokens" ? "tokenOff" : "costOff", stroke: OFF_FILL, strokeWidth: 2, dot: false, activeDot: { r: 3 }, name: t("usage-stats.off") }),
        ],
      }),
    }),
  })
}
