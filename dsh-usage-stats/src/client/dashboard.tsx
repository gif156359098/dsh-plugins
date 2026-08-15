import { useEffect, useRef, useState, useSyncExternalStore } from "react"
import { jsx, jsxs } from "react/jsx-runtime"
import { DailyBars, HourlyBars, formatTokens, formatYuan } from "./charts"
import type { OpenStore } from "./open-store"
import type { Range, UsageApiResult, UsageSummary } from "./usage-api"

export interface DashboardDeps {
  t: (k: string) => string
  store: OpenStore
  summary: (range: Range) => Promise<UsageApiResult>
  refreshSeconds: () => number
  windows: () => Array<[number, number]>
}

const RANGES: Range[] = ["today", "7d", "30d", "all"]

type LoadState =
  | { kind: "idle" }
  | { kind: "loading" }
  | { kind: "ready"; data: UsageSummary }
  | { kind: "error"; message: string }

export function Dashboard(props: DashboardDeps): JSX.Element | null {
  const { t, store, summary, refreshSeconds, windows } = props
  const open = useSyncExternalStore(
    (l) => store.subscribe(l),
    () => store.getSnapshot(),
  )
  const [range, setRange] = useState<Range>("today")
  const [state, setState] = useState<LoadState>({ kind: "idle" })
  const loadingRef = useRef(false)
  const rangeRef = useRef(range)
  rangeRef.current = range

  const load = async () => {
    if (loadingRef.current) return
    loadingRef.current = true
    setState({ kind: "loading" })
    try {
      const r = await summary(rangeRef.current)
      if (r.ok) setState({ kind: "ready", data: r.value })
      else setState({ kind: "error", message: r.error.code + ": " + r.error.message })
    } catch (err) {
      setState({ kind: "error", message: err instanceof Error ? err.message : String(err) })
    } finally {
      loadingRef.current = false
    }
  }

  useEffect(() => {
    if (!open) return
    void load()
  }, [open, range])

  useEffect(() => {
    if (!open) return
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") store.set(false)
    }
    document.addEventListener("keydown", onKey)
    const seconds = refreshSeconds()
    if (seconds <= 0) return () => {
      document.removeEventListener("keydown", onKey)
    }
    const interval = setInterval(() => {
      void load()
    }, seconds * 1000)
    return () => {
      clearInterval(interval)
      document.removeEventListener("keydown", onKey)
    }
  }, [open])

  if (!open) return null

  const close = () => store.set(false)
  const data = state.kind === "ready" ? state.data : null

  return jsxs("div", {
    className: "ust-dashboard",
    children: [
      jsxs("header", {
        className: "ust-head",
        children: [
          jsx("h1", { className: "ust-title", children: t("usage-stats.title") }),
          jsxs("div", {
            className: "ust-seg",
            children: RANGES.map((r) =>
              jsx("button", {
                type: "button",
                className: "ust-segItem" + (r === range ? " ust-segActive" : ""),
                onClick: () => setRange(r),
                children: t("usage-stats.range." + r),
              }, r),
            ),
          }),
          jsx("button", { type: "button", className: "ust-refresh", onClick: () => void load(), children: t("usage-stats.refresh") }),
          jsx("button", { type: "button", className: "ust-close", "aria-label": t("usage-stats.close"), onClick: close, children: "×" }),
        ],
      }),
      state.kind === "error" &&
        jsxs("div", {
          className: "ust-banner ust-error",
          children: [
            jsx("span", { children: t("usage-stats.error.unavailable") + " (" + state.message + ")" }),
            jsx("button", { type: "button", className: "ust-retry", onClick: () => void load(), children: t("usage-stats.error.retry") }),
          ],
        }),
      data !== null &&
        jsxs("div", {
          className: "ust-body",
          children: [
            !data.meta.enabled && jsx("div", { className: "ust-banner", children: t("usage-stats.meta.disabled") }),
            data.totals.requests === 0
              ? jsx("div", { className: "ust-empty", children: t("usage-stats.meta.empty") })
              : jsxs("div", {
              className: "ust-content",
              children: [
                jsxs("div", {
                  className: "ust-pills",
                  children: [
                    jsx("span", { className: "ust-pill ust-pillPeak", children: t("usage-stats.cost.peak") + " " + formatYuan(data.totals.costPeak) }),
                    jsx("span", { className: "ust-pill ust-pillOff", children: t("usage-stats.cost.off") + " " + formatYuan(data.totals.costOff) }),
                  ],
                }),
                jsxs("div", {
                  className: "ust-cards",
                  children: [
                    jsx("div", { className: "ust-statCard", children: [jsx("i", { children: t("usage-stats.cost.total") }), jsx("b", { children: formatYuan(data.totals.cost) })] }),
                    jsx("div", { className: "ust-statCard", children: [jsx("i", { children: t("usage-stats.tokens") }), jsx("b", { children: formatTokens(data.totals.tokens) }), jsx("em", { children: "in " + formatTokens(data.totals.inputHit + data.totals.inputMiss) + " / out " + formatTokens(data.totals.output) })] }),
                    jsx("div", { className: "ust-statCard", children: [jsx("i", { children: t("usage-stats.requests") }), jsx("b", { children: String(data.totals.requests) })] }),
                    jsx("div", { className: "ust-statCard", children: [jsx("i", { children: t("usage-stats.models") }), jsx("b", { children: String(data.totals.models) })] }),
                  ],
                }),
                range === "today"
                  ? jsx(HourlyBars, { rows: data.hourly, windows: windows(), t })
                  : jsx(DailyBars, { rows: data.daily, t }),
                jsxs("table", {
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
                      children: data.byModel.map((m) =>
                        jsxs("tr", {
                          children: [
                            jsx("td", { children: m.model }),
                            jsx("td", { children: String(m.requests) }),
                            jsx("td", { children: formatTokens(m.inputHit) }),
                            jsx("td", { children: formatTokens(m.inputMiss) }),
                            jsx("td", { children: formatTokens(m.output) }),
                            jsx("td", { children: formatTokens(m.tokens) }),
                            jsx("td", { children: formatYuan(m.costPeak) }),
                            jsx("td", { children: formatYuan(m.costOff) }),
                            jsx("td", { children: formatYuan(m.cost) }),
                          ],
                        }, m.model),
                      ),
                    }),
                  ],
                }),
                data.meta.unPricedModels.length > 0 &&
                  jsx("div", { className: "ust-banner", children: t("usage-stats.meta.unPriced").replace("{n}", String(data.meta.unPricedModels.length)).replace("{models}", data.meta.unPricedModels.join(", ")) }),
                data.meta.corruptedCount > 0 &&
                  jsx("div", { className: "ust-banner", children: t("usage-stats.meta.corrupted").replace("{n}", String(data.meta.corruptedCount)) }),
                data.meta.since !== null &&
                  jsx("div", { className: "ust-since", children: t("usage-stats.meta.since").replace("{date}", new Date(data.meta.since).toLocaleString()) }),
              ],
            }),
          ],
        }),
    ],
  })
}
