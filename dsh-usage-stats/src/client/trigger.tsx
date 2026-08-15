import { jsx } from "react/jsx-runtime"
import type { OpenStore } from "./open-store"

export interface UsageTriggerProps {
  t: (key: string) => string
  store: OpenStore
  wide?: boolean
}

export function UsageTrigger(props: UsageTriggerProps): JSX.Element {
  const { t, store, wide } = props
  const label = t("usage-stats.open")
  return jsx("button", {
    type: "button",
    className: "ust-trigger" + (wide === false ? " ust-triggerRail" : ""),
    "aria-label": label,
    title: label,
    onClick: () => store.toggle(),
    children: [
      jsx("span", { className: "ust-triggerIcon", children: "📊" }),
      wide !== false && jsx("span", { className: "ust-triggerLabel", children: label }),
    ],
  })
}
