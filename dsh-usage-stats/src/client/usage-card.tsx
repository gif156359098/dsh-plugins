import { memo, useState, useSyncExternalStore } from "react"
import { jsx, jsxs } from "react/jsx-runtime"
import type { ChangeEvent } from "react"
import type { CardModel } from "./card-model"

export interface UsageCardProps {
  t: (key: string) => string
  model: CardModel
}

// memo：props（t/model）恒稳定 → 数据刷新时完全不重渲染
// 与仪表盘其余区块隔离：设置面板的展开/编辑状态只由自身 state 与 model 驱动
export const UsageCard = memo(function UsageCard(props: UsageCardProps): JSX.Element {
  const { t, model } = props
  const [open, setOpen] = useState(false)
  const snap = useSyncExternalStore(
    (l) => model.subscribe(l),
    () => model.getSnapshot(),
  )
  return jsxs("li", {
    className: "ust-card" + (open ? " ust-cardOpen" : ""),
    children: [
      jsxs("button", {
        type: "button",
        className: "ust-cardHead",
        "aria-expanded": open,
        onClick: () => setOpen(!open),
        children: [
          jsxs("span", {
            className: "ust-cardTitle",
            children: [
              jsx("span", { className: "ust-cardName", children: t("usage-stats.card.title") }),
              jsx("span", { className: "ust-cardDesc", children: t("usage-stats.card.description") }),
            ],
          }),
          snap.dirty && jsx("span", { className: "ust-unsaved", children: t("usage-stats.unsaved") }),
          jsx("svg", {
            className: "ust-cardChevron",
            width: 14,
            height: 14,
            viewBox: "0 0 14 14",
            "aria-hidden": true,
            children: jsx("path", { d: "M11.8486 5.5L7.42429 9.92429C7.18997 10.1586 6.81003 10.1586 6.57571 9.92429L2.15142 5.5", fill: "none", stroke: "currentColor", "stroke-width": 1.5, "stroke-linecap": "round" }),
          }),
        ],
      }),
      open &&
        jsxs("div", {
          className: "ust-cardBody",
          children: [
            snap.loadFailed &&
              jsxs("div", {
                className: "ust-field",
                children: [
                  jsx("span", { className: "ust-error", children: t("usage-stats.configLoadFailed") }),
                  jsx("button", { type: "button", className: "ust-reset", onClick: () => model.retry(), children: t("usage-stats.error.retry") }),
                ],
              }),
            jsxs("div", {
              className: "ust-field",
              children: [
                jsxs("label", {
                  className: "ust-checkRow",
                  children: [
                    jsx("input", { type: "checkbox", checked: snap.enabled, onChange: (e: ChangeEvent<HTMLInputElement>) => model.setEnabled(e.target.checked) }),
                    jsx("span", { className: "ust-checkLabel", children: t("usage-stats.enabled") }),
                  ],
                }),
              ],
            }),
            jsxs("div", {
              className: "ust-field",
              children: [
                jsxs("label", {
                  className: "ust-checkRow",
                  children: [
                    jsx("input", { type: "checkbox", checked: snap.sidebarCost, onChange: (e: ChangeEvent<HTMLInputElement>) => model.setSidebarCost(e.target.checked) }),
                    jsx("span", { className: "ust-checkLabel", children: t("usage-stats.card.sidebarCost") }),
                  ],
                }),
                jsx("span", { className: "ust-hint", children: t("usage-stats.card.sidebarCostHint") }),
              ],
            }),
            jsxs("div", {
              className: "ust-field",
              children: [
                jsxs("div", {
                  className: "ust-labelRow",
                  children: [
                    jsx("label", { className: "ust-label", children: t("usage-stats.peakWindows") }),
                    jsx("button", { type: "button", className: "ust-reset", onClick: () => model.resetWindows(), children: t("usage-stats.reset") }),
                  ],
                }),
                jsx("input", {
                  className: "ust-input" + (snap.windowsInvalid ? " ust-inputInvalid" : ""),
                  value: snap.windowsText,
                  onChange: (e: ChangeEvent<HTMLInputElement>) => model.setWindowsText(e.target.value),
                }),
                jsx("span", { className: "ust-hint", children: t("usage-stats.peakWindowsHint") }),
              ],
            }),
            jsxs("div", {
              className: "ust-field",
              children: [
                jsxs("div", {
                  className: "ust-labelRow",
                  children: [
                    jsx("label", { className: "ust-label", children: t("usage-stats.prices") }),
                    jsx("button", { type: "button", className: "ust-reset", onClick: () => model.resetPrices(), children: t("usage-stats.reset") }),
                  ],
                }),
                jsx("textarea", {
                  className: "ust-textarea" + (snap.pricesInvalid ? " ust-inputInvalid" : ""),
                  value: snap.pricesText,
                  onChange: (e: ChangeEvent<HTMLTextAreaElement>) => model.setPricesText(e.target.value),
                  spellCheck: false,
                }),
                jsx("span", { className: "ust-hint", children: t("usage-stats.pricesHint") }),
              ],
            }),
            jsxs("div", {
              className: "ust-field",
              children: [
                jsxs("div", {
                  className: "ust-labelRow",
                  children: [
                    jsx("label", { className: "ust-label", children: t("usage-stats.retention") }),
                    jsx("button", { type: "button", className: "ust-reset", onClick: () => model.resetRetention(), children: t("usage-stats.reset") }),
                  ],
                }),
                jsx("input", {
                  type: "number",
                  className: "ust-input" + (snap.retentionInvalid ? " ust-inputInvalid" : ""),
                  value: snap.retentionText,
                  onChange: (e: ChangeEvent<HTMLInputElement>) => model.setRetentionText(e.target.value),
                }),
                jsx("span", { className: "ust-hint", children: t("usage-stats.retentionHint") }),
              ],
            }),
            jsxs("div", {
              className: "ust-field",
              children: [
                jsxs("div", {
                  className: "ust-labelRow",
                  children: [
                    jsx("label", { className: "ust-label", children: t("usage-stats.refreshSeconds") }),
                    jsx("button", { type: "button", className: "ust-reset", onClick: () => model.resetRefresh(), children: t("usage-stats.reset") }),
                  ],
                }),
                jsx("input", {
                  type: "number",
                  className: "ust-input" + (snap.refreshInvalid ? " ust-inputInvalid" : ""),
                  value: snap.refreshText,
                  onChange: (e: ChangeEvent<HTMLInputElement>) => model.setRefreshText(e.target.value),
                }),
                jsx("span", { className: "ust-hint", children: t("usage-stats.refreshHint") }),
              ],
            }),
            snap.failed && jsx("div", { className: "ust-error", children: t("usage-stats.saveFailed") }),
            jsxs("div", {
              className: "ust-cardFooter",
              children: [
                jsx("button", { type: "button", className: "ust-discard", disabled: !snap.dirty, onClick: () => model.discard(), children: t("usage-stats.discard") }),
                jsx("button", {
                  type: "button",
                  className: "ust-save",
                  disabled: !snap.dirty || snap.saving || !snap.ready,
                  onClick: () => void model.save(),
                  children: snap.saving ? t("usage-stats.saving") : t("usage-stats.save"),
                }),
              ],
            }),
          ],
        }),
    ],
  })
})