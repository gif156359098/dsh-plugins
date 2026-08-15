import { jsx, jsxs } from "react/jsx-runtime"
import type { UsageDayRow, UsageHourRow } from "./usage-api"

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

const PEAK_FILL = "rgb(65,118,230)"
const OFF_FILL = "rgba(65,118,230,0.35)"

export function HourlyBars(props: {
  rows: UsageHourRow[]
  windows: Array<[number, number]>
  t: (k: string) => string
}): JSX.Element {
  const { rows, windows, t } = props
  const max = Math.max(1, ...rows.map((r) => r.costPeak + r.costOff))
  const W = 720
  const H = 120
  const barW = W / 24 - 2
  return jsx("svg", {
    viewBox: "0 0 " + W + " " + H,
    role: "img",
    "aria-label": t("usage-stats.chart.hourlyTitle"),
    children: [
      windows.map(([s, e]) =>
        jsx("rect", {
          x: (s * W) / 24,
          y: 0,
          width: ((e - s) * W) / 24,
          height: H,
          fill: "rgba(65,118,230,0.07)",
          "data-peak": true,
        }, "peak-" + s + "-" + e),
      ),
      rows.map((r) => {
        const total = r.costPeak + r.costOff
        const h = Math.max(1, (total / max) * (H - 4))
        return jsxs("g", {
          "data-hour": r.hour,
          children: [
            jsx("title", { children: r.hour + ":00 · " + formatTokens(r.tokens) + " · " + formatYuan(total) + " · " + (r.costPeak > 0 ? t("usage-stats.peak") : t("usage-stats.off")) }),
            jsx("rect", {
              x: (r.hour * W) / 24 + 1,
              y: H - h,
              width: barW,
              height: h,
              rx: 2,
              "data-hour": r.hour,
              fill: r.costPeak > 0 ? PEAK_FILL : OFF_FILL,
            }),
          ],
        }, "h" + r.hour)
      }),
    ],
  })
}

export function DailyBars(props: { rows: UsageDayRow[]; t: (k: string) => string }): JSX.Element {
  const { rows, t } = props
  const max = Math.max(1, ...rows.map((r) => r.costPeak + r.costOff))
  const W = 720
  const H = 120
  const n = Math.max(1, rows.length)
  const barW = W / n - 2
  return jsx("svg", {
    viewBox: "0 0 " + W + " " + H,
    role: "img",
    "aria-label": t("usage-stats.chart.dailyTitle"),
    children: rows.map((r, i) => {
      const peakH = Math.max(1, (r.costPeak / max) * (H - 4))
      const offH = Math.max(1, (r.costOff / max) * (H - 4))
      return jsxs("g", {
        "data-day": r.day,
        children: [
          jsx("title", { children: r.day + " · " + formatTokens(r.tokens) + " · " + formatYuan(r.costPeak + r.costOff) }),
          jsx("rect", {
            x: i * (W / n) + 1,
            y: H - peakH - offH,
            width: barW,
            height: peakH + offH,
            rx: 2,
            fill: PEAK_FILL,
          }),
          jsx("rect", {
            x: i * (W / n) + 1,
            y: H - offH,
            width: barW,
            height: offH,
            rx: 2,
            fill: OFF_FILL,
          }),
        ],
      }, r.day)
    }),
  })
}
