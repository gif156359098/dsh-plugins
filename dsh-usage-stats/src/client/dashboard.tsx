import { memo, useCallback, useEffect, useMemo, useSyncExternalStore } from "react"
import { jsx, jsxs } from "react/jsx-runtime"
import { DailyBars, DailyLines, HourlyBars, HourlyLines, fmtTokens, formatYuan } from "./charts"
import type { ChartMetric, ChartType, TokenUnit } from "./charts"
import type { OpenStore } from "./open-store"
import type { Range, UsageDayRow, UsageHourRow, UsageSummary } from "./usage-api"
import type { SummaryStore } from "./summary-store"
import type { PrefsStore } from "./prefs-store"
import { UsageCard } from "./usage-card"
import type { CardModel } from "./card-model"

export interface DashboardDeps {
  t: (k: string) => string
  store: OpenStore
  summaryStore: SummaryStore
  windows: () => Array<[number, number]>
  model: CardModel
  prefs: PrefsStore
}

const RANGES: Range[] = ["today", "7d", "30d", "all"]

// ---------- memo 子组件：数据刷新时 props 不变者跳过渲染 ----------

const Header = memo(function Header(props: {
  t: (k: string) => string
  range: Range
  onRange: (r: Range) => void
  onRefresh: () => void
  onClose: () => void
}): JSX.Element {
  const { t, range, onRange, onRefresh, onClose } = props
  return jsxs("header", {
    className: "ust-head",
    children: [
      jsx("h1", { className: "ust-title", children: t("usage-stats.title") }),
      jsxs("div", {
        className: "ust-seg",
        children: RANGES.map((r) =>
          jsx("button", {
            type: "button",
            className: "ust-segItem" + (r === range ? " ust-segActive" : ""),
            onClick: () => onRange(r),
            children: t("usage-stats.range." + r),
          }, r),
        ),
      }),
      jsx("button", { type: "button", className: "ust-refresh", onClick: onRefresh, children: t("usage-stats.refresh") }),
      jsx("button", {
        type: "button",
        className: "ust-close",
        "aria-label": t("usage-stats.close"),
        onClick: onClose,
        children: jsx("svg", {
          width: 16,
          height: 16,
          viewBox: "0 0 1024 1024",
          fill: "currentColor",
          "aria-hidden": true,
          children: jsx("path", {
            fillRule: "evenodd",
            d: "M799.855 166.312c.023.007.043.018.084.059l57.69 57.69c.041.041.052.06.059.084a.118.118 0 0 1 0 .069c-.007.023-.018.042-.059.083L569.926 512l287.703 287.703c.041.04.052.06.059.083a.118.118 0 0 1 0 .07c-.007.022-.018.042-.059.083l-57.69 57.69c-.041.041-.06.052-.084.059a.118.118 0 0 1-.069 0c-.023-.007-.042-.018-.083-.059L512 569.926 224.297 857.629c-.04.041-.06.052-.083.059a.118.118 0 0 1-.07 0c-.022-.007-.042-.018-.083-.059l-57.69-57.69c-.041-.041-.052-.06-.059-.084a.118.118 0 0 1 0-.069c.007-.023.018-.042.059-.083L454.073 512 166.371 224.297c-.041-.04-.052-.06-.059-.083a.118.118 0 0 1 0-.07c.007-.022.018-.042.059-.083l57.69-57.69c.041-.041.06-.052.084-.059a.118.118 0 0 1 .069 0c.023.007.042.018.083.059L512 454.073l287.703-287.702c.04-.041.06-.052.083-.059a.118.118 0 0 1 .07 0Z",
          }),
        }),
      }),
    ],
  })
})

const StatsCards = memo(function StatsCards(props: { t: (k: string) => string; data: UsageSummary; unit: TokenUnit }): JSX.Element {
  const { t, data, unit } = props
  return jsxs("div", {
    className: "ust-cards",
    children: [
      jsx("div", { className: "ust-statCard", children: [jsx("i", { children: t("usage-stats.cost.total") }), jsx("b", { children: formatYuan(data.totals.cost) })] }),
      jsx("div", { className: "ust-statCard", children: [jsx("i", { children: t("usage-stats.tokens") }), jsx("b", { children: fmtTokens(data.totals.tokens, unit) }), jsx("em", { children: "in " + fmtTokens(data.totals.inputHit + data.totals.inputMiss, unit) + " / out " + fmtTokens(data.totals.output, unit) })] }),
      jsx("div", { className: "ust-statCard", children: [jsx("i", { children: t("usage-stats.requests") }), jsx("b", { children: String(data.totals.requests) })] }),
      jsx("div", { className: "ust-statCard", children: [jsx("i", { children: t("usage-stats.models") }), jsx("b", { children: String(data.totals.models) })] }),
    ],
  })
})

const ChartPanel = memo(function ChartPanel(props: {
  t: (k: string) => string
  range: Range
  hourly: UsageHourRow[]
  daily: UsageDayRow[]
  windows: Array<[number, number]>
  metric: ChartMetric
  unit: TokenUnit
  type: ChartType
}): JSX.Element {
  const { t, range, hourly, daily, windows, metric, unit, type } = props
  if (range === "today") {
    return type === "line"
      ? jsx(HourlyLines, { rows: hourly, windows, t, metric, unit })
      : jsx(HourlyBars, { rows: hourly, windows, t, metric, unit })
  }
  return type === "line"
    ? jsx(DailyLines, { rows: daily, t, metric, unit })
    : jsx(DailyBars, { rows: daily, t, metric, unit })
})

const ModelTable = memo(function ModelTable(props: { t: (k: string) => string; byModel: UsageSummary["byModel"]; unit: TokenUnit }): JSX.Element {
  const { t, byModel, unit } = props
  return jsxs("table", {
    className: "ust-table",
    children: [
      jsx("thead", {
        children: jsx("tr", {
          children: ["table.model", "table.requests", "table.inputHit", "table.inputMiss", "table.output", "table.totalTokens", "table.costPeak", "table.costOff", "table.cost"].map((k) =>
            jsx("th", { children: t("usage-stats." + k) }, k),
          ),
        }),
      }),
      jsx("tbody", {
        children: byModel.map((m) =>
          jsxs("tr", {
            children: [
              jsx("td", { children: m.model }),
              jsx("td", { children: String(m.requests) }),
              jsx("td", { children: fmtTokens(m.inputHit, unit) }),
              jsx("td", { children: fmtTokens(m.inputMiss, unit) }),
              jsx("td", { children: fmtTokens(m.output, unit) }),
              jsx("td", { children: fmtTokens(m.tokens, unit) }),
              jsx("td", { children: formatYuan(m.costPeak) }),
              jsx("td", { children: formatYuan(m.costOff) }),
              jsx("td", { children: formatYuan(m.cost) }),
            ],
          }, m.model),
        ),
      }),
    ],
  })
})

const MetaBanners = memo(function MetaBanners(props: { t: (k: string) => string; meta: UsageSummary["meta"] }): JSX.Element {
  const { t, meta } = props
  return jsxs("div", {
    children: [
      meta.unPricedModels.length > 0 &&
        jsx("div", { className: "ust-banner", children: t("usage-stats.meta.unPriced").replace("{n}", String(meta.unPricedModels.length)).replace("{models}", meta.unPricedModels.join(", ")) }),
      meta.corruptedCount > 0 &&
        jsx("div", { className: "ust-banner", children: t("usage-stats.meta.corrupted").replace("{n}", String(meta.corruptedCount)) }),
      (meta.writeFailures ?? 0) > 0 &&
        jsx("div", { className: "ust-banner", children: t("usage-stats.meta.writeFailures").replace("{n}", String(meta.writeFailures ?? 0)) }),
      meta.since !== null &&
        jsx("div", { className: "ust-since", children: t("usage-stats.meta.since").replace("{date}", new Date(meta.since).toLocaleString()) }),
    ],
  })
})

// ---------- Dashboard：纯视图（订阅 store，不持有数据生命周期） ----------

export function Dashboard(props: DashboardDeps): JSX.Element | null {
  const { t, store, summaryStore, windows, model, prefs } = props
  const open = useSyncExternalStore(
    (l) => store.subscribe(l),
    () => store.getSnapshot(),
  )
  const snap = useSyncExternalStore(
    (l) => summaryStore.subscribe(l),
    () => summaryStore.getSnapshot(),
  )
  const modelSnap = useSyncExternalStore(
    (l) => model.subscribe(l),
    () => model.getSnapshot(),
  )
  const prefsSnap = useSyncExternalStore(
    (l) => props.prefs.subscribe(l),
    () => props.prefs.getSnapshot(),
  )

  const close = useCallback(() => store.set(false), [store])
  const onRange = useCallback((r: Range) => summaryStore.setRange(r), [summaryStore])
  const onRefresh = useCallback(() => summaryStore.refresh(), [summaryStore])
  const wins = useMemo(() => windows(), [windows])

  // 打开时立即拉取；关闭不拉
  useEffect(() => {
    if (!open) return
    summaryStore.refresh()
  }, [open, summaryStore])

  // 定时刷新：跟随已保存的 refreshSeconds（保存后即时生效）；关闭即停
  useEffect(() => {
    summaryStore.setAutoRefreshSeconds(open ? modelSnap.refreshSeconds : 0)
    return () => summaryStore.setAutoRefreshSeconds(0)
  }, [open, modelSnap.refreshSeconds, summaryStore])

  useEffect(() => {
    if (!open) return
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") store.set(false)
    }
    document.addEventListener("keydown", onKey)
    return () => document.removeEventListener("keydown", onKey)
  }, [open, store])

  if (!open) return null

  const data = snap.data
  const errorBanner =
    snap.error !== null &&
    jsxs("div", {
      className: "ust-banner ust-error",
      children: [
        jsx("span", { children: t("usage-stats.error.unavailable") + " (" + snap.error + ")" }),
        jsx("button", { type: "button", className: "ust-retry", onClick: onRefresh, children: t("usage-stats.error.retry") }),
      ],
    })

  return jsxs("div", {
    className: "ust-dashboard",
    children: [
      jsx(Header, { t, range: snap.range, onRange, onRefresh, onClose: close }),
      snap.error !== null && data === null && errorBanner,
      data !== null &&
        jsxs("div", {
          className: "ust-body",
          children: [
            !data.meta.enabled && jsx("div", { className: "ust-banner", children: t("usage-stats.meta.disabled") }),
            snap.error !== null && errorBanner,
            prefsSnap.saveFailed &&
              jsxs("div", {
                className: "ust-banner ust-error",
                children: [
                  jsx("span", { children: t("usage-stats.prefs.saveFailed") }),
                  jsx("button", { type: "button", className: "ust-retry", onClick: () => prefs.save(), children: t("usage-stats.error.retry") }),
                ],
              }),
            // 无数据也渲染完整 UI（数值为 0），仅保留一行轻量提示
            data.totals.requests === 0 &&
              jsx("div", { className: "ust-hint", children: t("usage-stats.meta.empty") }),
            jsxs("div", {
              className: "ust-content",
              children: [
                jsxs("div", {
                  className: "ust-pills",
                  children: [
                    jsx("span", { className: "ust-pill ust-pillPeak", children: t("usage-stats.cost.peak") + " " + formatYuan(data.totals.costPeak) }),
                    jsx("span", { className: "ust-pill ust-pillOff", children: t("usage-stats.cost.off") + " " + formatYuan(data.totals.costOff) }),
                  ],
                }),
                jsx(StatsCards, { t, data, unit: prefsSnap.unit }),
                jsxs("div", {
                  className: "ust-toolbar",
                  children: [
                    jsxs("div", {
                      className: "ust-seg",
                      children: (["cost", "tokens"] as ChartMetric[]).map((m) =>
                        jsx("button", {
                          type: "button",
                          className: "ust-segItem" + (m === prefsSnap.metric ? " ust-segActive" : ""),
                          onClick: () => prefs.setMetric(m),
                          children: t("usage-stats.metric." + m),
                        }, m),
                      ),
                    }),
                    jsxs("div", {
                      className: "ust-seg",
                      children: (["bar", "line"] as ChartType[]).map((c) =>
                        jsx("button", {
                          type: "button",
                          className: "ust-segItem" + (c === prefsSnap.chart ? " ust-segActive" : ""),
                          onClick: () => prefs.setChart(c),
                          children: t("usage-stats.chart." + c),
                        }, c),
                      ),
                    }),
                    jsxs("div", {
                      className: "ust-seg ust-segAuto",
                      children: (["km", "cn"] as TokenUnit[]).map((u) =>
                        jsx("button", {
                          type: "button",
                          className: "ust-segItem" + (u === prefsSnap.unit ? " ust-segActive" : ""),
                          onClick: () => prefs.setUnit(u),
                          children: t("usage-stats.unit." + u),
                        }, u),
                      ),
                    }),
                  ],
                }),
                jsx(ChartPanel, { t, range: snap.range, hourly: data.hourly, daily: data.daily, windows: wins, metric: prefsSnap.metric, unit: prefsSnap.unit, type: prefsSnap.chart }),
                jsx(ModelTable, { t, byModel: data.byModel, unit: prefsSnap.unit }),
                jsx(MetaBanners, { t, meta: data.meta }),
                jsx(UsageCard, { t, model }),
              ],
            }),
          ],
        }),
    ],
  })
}