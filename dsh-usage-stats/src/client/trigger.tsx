import { useEffect, useRef, useState } from "react"
import { jsx, jsxs } from "react/jsx-runtime"
import { formatCompactYuan } from "./charts"
import type { OpenStore } from "./open-store"
import type { Range, UsageApiResult } from "./usage-api"

// 官方 primitives IconDataOutline16 path（用量/统计表盘，currentColor）
const ICON_DATA_OUTLINE_16 =
  "M12.0997 8.54554C12.2905 8.54989 12.3541 8.58056 12.4535 8.74614L12.8849 9.46387C12.9851 9.63071 13.0464 9.66013 13.2388 9.66447H14.1138C14.3417 9.66448 14.3512 9.66937 14.4686 9.86507L14.892 10.5717C14.9942 10.7422 14.9948 10.8247 14.892 10.9961L14.4756 11.6906C14.3741 11.8677 14.3694 11.9379 14.4756 12.115L14.892 12.8096C14.9942 12.9801 14.9947 13.0625 14.892 13.234L14.4686 13.9406C14.3643 14.1028 14.3063 14.1354 14.1138 14.1412H13.2388C13.0465 14.1456 12.985 14.1752 12.8849 14.3418L12.4535 15.0595C12.353 15.2195 12.2895 15.2558 12.0997 15.2601H11.2237C10.9962 15.2601 10.9871 15.2548 10.8699 15.0595L10.4384 14.3418C10.3383 14.175 10.2767 14.1456 10.0846 14.1412H9.2096C9.01854 14.1355 8.95761 14.1006 8.85477 13.9406L8.43139 13.234C8.32562 13.0576 8.33148 12.9862 8.43139 12.8096L8.84771 12.115C8.95165 11.9416 8.94659 11.863 8.84771 11.6906L8.43139 10.9961C8.32767 10.8232 8.33411 10.7437 8.43139 10.5717L8.85477 9.86507C8.95447 9.69891 9.01875 9.67017 9.2096 9.66447H10.0846C10.2741 9.66441 10.3414 9.62547 10.4384 9.46387L10.8699 8.74614C10.987 8.55106 10.9963 8.54554 11.2237 8.54554H12.0997ZM11.6612 10.232C11.3326 10.7798 10.8155 11.0948 10.1743 11.106C10.4443 11.61 10.4425 12.1976 10.1743 12.6987C10.803 12.7096 11.3391 13.0359 11.6612 13.5727C11.9855 13.0323 12.5131 12.7098 13.148 12.6987C12.879 12.196 12.8789 11.6086 13.148 11.106C12.5076 11.0948 11.9894 10.7794 11.6612 10.232Z"

export interface UsageTriggerProps {
  t: (key: string, params?: Record<string, unknown>) => string
  store: OpenStore
  wide?: boolean
  /** 今日/区间汇总（host 侧已按峰谷计价）；trigger 只取 range "today"。 */
  summary: (range: Range) => Promise<UsageApiResult>
  /** 侧边栏消费开关（每次调用时求值，保证配置变更后 ≤1 刷新周期生效）。 */
  sidebarCost: () => boolean
  /** 自动刷新秒数（每次调用时求值）；≤0 表示仅挂载时拉取一次。 */
  refreshSeconds: () => number
}

type CostState =
  | { kind: "loading" }
  | { kind: "hidden" }
  | { kind: "error" }
  | { kind: "ok"; cost: number }

export function UsageTrigger(props: UsageTriggerProps): JSX.Element {
  const { t, store, wide, summary, sidebarCost, refreshSeconds } = props
  const label = t("usage-stats.open")
  const [cost, setCost] = useState<CostState>({ kind: "loading" })
  const seq = useRef(0)

  useEffect(() => {
    let timer: number | undefined
    const arm = (): void => {
      if (timer !== undefined) window.clearInterval(timer)
      timer = undefined
      const secs = refreshSeconds()
      if (secs > 0) timer = window.setInterval(() => void tick(), secs * 1000)
    }
    const tick = async (): Promise<void> => {
      const id = ++seq.current
      if (!sidebarCost()) {
        setCost({ kind: "hidden" })
        arm()
        return
      }
      const r = await summary("today")
      if (id !== seq.current) return
      if (!r.ok) {
        setCost({ kind: "error" })
      } else {
        setCost(r.value.meta.enabled ? { kind: "ok", cost: r.value.totals.cost } : { kind: "hidden" })
      }
      arm()
    }
    void tick()
    return () => {
      seq.current++
      if (timer !== undefined) window.clearInterval(timer)
    }
  }, [])

  const button = jsx("button", {
    type: "button",
    className: "ust-trigger" + (wide === false ? " ust-triggerRail" : ""),
    "aria-label": label,
    title: label,
    onClick: () => store.toggle(),
    children: [
      jsx("svg", {
        className: "ust-triggerIcon",
        width: 16,
        height: 16,
        // 官方 path 的包围盒为 (8.33,8.55)-(15.26,15.26)，裁剪 viewBox 使其充满画布
        viewBox: "8.1 8.3 7.35 7.15",
        fill: "none",
        "aria-hidden": true,
        children: jsx("path", { fillRule: "evenodd", clipRule: "evenodd", d: ICON_DATA_OUTLINE_16, fill: "currentColor" }),
      }),
      wide !== false && jsx("span", { className: "ust-triggerLabel", children: label }),
    ],
  })

  if (wide === false) return button

  const costEl =
    cost.kind === "ok"
      ? jsx("button", {
          type: "button",
          className: "ust-sidebarCost",
          title: t("usage-stats.sidebar.costTooltip", { value: cost.cost.toFixed(2) }),
          onClick: () => store.toggle(),
          children: [
            jsx("svg", {
              className: "ust-sidebarCostIcon",
              width: 14,
              height: 14,
              viewBox: "0 0 16 16",
              "aria-hidden": true,
              children: jsx("path", {
                d: "M2 12L6 8L9 10.5L14 4.5",
                fill: "none",
                stroke: "currentColor",
                "stroke-width": 1.5,
                "stroke-linecap": "round",
                "stroke-linejoin": "round",
              }),
            }),
            jsx("span", { className: "ust-sidebarCostText", children: formatCompactYuan(cost.cost) }),
          ],
        })
      : cost.kind === "hidden"
        ? null
        : jsx("span", {
            className: "ust-sidebarCostMuted",
            title: cost.kind === "error" ? t("usage-stats.sidebar.costUnavailable") : undefined,
            children: "—",
          })

  return jsxs("div", {
    className: "ust-triggerRow",
    children: [button, costEl],
  })
}
