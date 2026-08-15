import { useEffect, useRef, useState, useSyncExternalStore } from "react"
import { jsx, jsxs } from "react/jsx-runtime"
import { DailyBars, HourlyBars, fmtTokens, formatYuan } from "./charts"
import type { ChartMetric, TokenUnit } from "./charts"
import type { OpenStore } from "./open-store"
import type { Range, UsageApiResult, UsageSummary } from "./usage-api"
import { UsageCard } from "./usage-card"
import type { CardModel } from "./card-model"

export interface DashboardDeps {
  t: (k: string) => string
  store: OpenStore
  summary: (range: Range) => Promise<UsageApiResult>
  refreshSeconds: () => number
  windows: () => Array<[number, number]>
  model: CardModel
}

const RANGES: Range[] = ["today", "7d", "30d", "all"]

type LoadState =
  | { kind: "idle" }
  | { kind: "loading" }
  | { kind: "ready"; data: UsageSummary }
  | { kind: "error"; message: string }

export function Dashboard(props: DashboardDeps): JSX.Element | null {
  const { t, store, summary, refreshSeconds, windows, model } = props
  const open = useSyncExternalStore(
    (l) => store.subscribe(l),
    () => store.getSnapshot(),
  )
  const [range, setRange] = useState<Range>("today")
  const [metric, setMetric] = useState<ChartMetric>("cost")
  const [unit, setUnit] = useState<TokenUnit>("km")
  const [state, setState] = useState<LoadState>({ kind: "idle" })
  const loadingRef = useRef(false)
  // Set when load() was invoked while another load was in flight: once the
  // in-flight load settles, run a fresh load so no request is dropped.
  const rerunRef = useRef(false)
  const rangeRef = useRef(range)
  rangeRef.current = range

  const load = async () => {
    if (loadingRef.current) {
      rerunRef.current = true
      return
    }
    loadingRef.current = true
    // Capture the range at load start; a response for a stale range (the user
    // switched mid-flight) must be discarded, never applied.
    const target = rangeRef.current
    setState({ kind: "loading" })
    try {
      const r = await summary(target)
      if (rangeRef.current !== target) {
        // Stale response (the range switched mid-flight): discard it and make
        // sure a fresh load runs for the current range — the range-change
        // effect may have been bailed by the in-flight guard, so this flag is
        // what guarantees the new load actually happens.
        rerunRef.current = true
        return
      }
      if (r.ok) setState({ kind: "ready", data: r.value })
      else setState({ kind: "error", message: r.error.code + ": " + r.error.message })
    } catch (err) {
      if (rangeRef.current !== target) {
        rerunRef.current = true
        return
      }
      setState({ kind: "error", message: err instanceof Error ? err.message : String(err) })
    } finally {
      loadingRef.current = false
      if (rerunRef.current) {
        rerunRef.current = false
        void load()
      }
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
          jsx("button", {
            type: "button",
            className: "ust-close",
            "aria-label": t("usage-stats.close"),
            onClick: close,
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
                    jsx("div", { className: "ust-statCard", children: [jsx("i", { children: t("usage-stats.tokens") }), jsx("b", { children: fmtTokens(data.totals.tokens, unit) }), jsx("em", { children: "in " + fmtTokens(data.totals.inputHit + data.totals.inputMiss, unit) + " / out " + fmtTokens(data.totals.output, unit) })] }),
                    jsx("div", { className: "ust-statCard", children: [jsx("i", { children: t("usage-stats.requests") }), jsx("b", { children: String(data.totals.requests) })] }),
                    jsx("div", { className: "ust-statCard", children: [jsx("i", { children: t("usage-stats.models") }), jsx("b", { children: String(data.totals.models) })] }),
                  ],
                }),
                jsxs("div", {
                  className: "ust-toolbar",
                  children: [
                    jsxs("div", {
                      className: "ust-seg",
                      children: (["cost", "tokens"] as ChartMetric[]).map((m) =>
                        jsx("button", {
                          type: "button",
                          className: "ust-segItem" + (m === metric ? " ust-segActive" : ""),
                          onClick: () => setMetric(m),
                          children: t("usage-stats.metric." + m),
                        }, m),
                      ),
                    }),
                    jsxs("div", {
                      className: "ust-seg ust-segAuto",
                      children: (["km", "cn"] as TokenUnit[]).map((u) =>
                        jsx("button", {
                          type: "button",
                          className: "ust-segItem" + (u === unit ? " ust-segActive" : ""),
                          onClick: () => setUnit(u),
                          children: t("usage-stats.unit." + u),
                        }, u),
                      ),
                    }),
                  ],
                }),
                range === "today"
                  ? jsx(HourlyBars, { rows: data.hourly, windows: windows(), t, metric, unit })
                  : jsx(DailyBars, { rows: data.daily, t, metric, unit }),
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
                }),
                data.meta.unPricedModels.length > 0 &&
                  jsx("div", { className: "ust-banner", children: t("usage-stats.meta.unPriced").replace("{n}", String(data.meta.unPricedModels.length)).replace("{models}", data.meta.unPricedModels.join(", ")) }),
                data.meta.corruptedCount > 0 &&
                  jsx("div", { className: "ust-banner", children: t("usage-stats.meta.corrupted").replace("{n}", String(data.meta.corruptedCount)) }),
                (data.meta.writeFailures ?? 0) > 0 &&
                  jsx("div", { className: "ust-banner", children: t("usage-stats.meta.writeFailures").replace("{n}", String(data.meta.writeFailures ?? 0)) }),
                data.meta.since !== null &&
                  jsx("div", { className: "ust-since", children: t("usage-stats.meta.since").replace("{date}", new Date(data.meta.since).toLocaleString()) }),
                jsx(UsageCard, { t, model }),
              ],
            }),
          ],
        }),
    ],
  })
}