// @vitest-environment jsdom
import { describe, expect, it, vi } from "vitest"
import { createRoot } from "react-dom/client"
import { jsx } from "react/jsx-runtime"
import { createOpenStore } from "../src/client/open-store"
import { UsageTrigger } from "../src/client/trigger"
import type { UsageApiResult } from "../src/client/usage-api"

const t = (key: string, params?: Record<string, unknown>): string =>
  params ? key + " " + JSON.stringify(params) : key

function okSummary(cost: number, enabled = true): () => Promise<UsageApiResult> {
  return async () => ({
    ok: true,
    value: {
      totals: { requests: 1, inputHit: 0, inputMiss: 0, output: 0, tokens: 0, costPeak: cost, costOff: 0, cost, models: 1 },
      byModel: [],
      daily: [],
      hourly: [],
      meta: { enabled, unPricedModels: [], corruptedCount: 0, since: null },
    },
  })
}

function errSummary(): () => Promise<UsageApiResult> {
  return async () => ({ ok: false, error: { code: "internal", message: "boom" } })
}

const render = async (props: Record<string, unknown>) => {
  const host = document.createElement("div")
  document.body.appendChild(host)
  const store = createOpenStore()
  const root = createRoot(host)
  root.render(jsx(UsageTrigger, { t, store, wide: true, summary: okSummary(0), sidebarCost: () => true, refreshSeconds: () => 0, ...props } as never))
  return { host, root, store }
}

describe("UsageTrigger", () => {
  it("renders a labeled button and toggles the store on click", async () => {
    const { host, root, store } = await render({})
    await vi.waitFor(() => expect(host.querySelector("button")).toBeTruthy())
    const btn = host.querySelector(".ust-trigger") as HTMLButtonElement
    expect(btn.textContent).toContain("usage-stats.open")
    expect(btn.getAttribute("aria-label")).toBe("usage-stats.open")
    // 官方 SVG 图标（非 emoji，跨平台渲染一致）
    expect(host.querySelector("svg.ust-triggerIcon")).toBeTruthy()
    expect(btn.textContent).not.toContain("📊")
    // 行容器存在（wide 模式），按钮与金额两端布局由 CSS justify-content 承担
    expect(host.querySelector(".ust-triggerRow")).toBeTruthy()
    expect(host.querySelector(".ust-triggerRow")!.contains(btn)).toBe(true)
    expect(store.getSnapshot()).toBe(false)
    btn.click()
    expect(store.getSnapshot()).toBe(true)
    btn.click()
    expect(store.getSnapshot()).toBe(false)
    root.unmount()
    host.remove()
  })
  it("shows compact today cost next to the button with full tooltip", async () => {
    const { host, root, store } = await render({ summary: okSummary(12345.67) })
    await vi.waitFor(() => expect(host.querySelector(".ust-sidebarCost")).toBeTruthy())
    const cost = host.querySelector(".ust-sidebarCost") as HTMLButtonElement
    expect(cost.textContent).toContain("¥1.2万")
    expect(cost.title).toBe(t("usage-stats.sidebar.costTooltip", { value: "12345.67" }))
    cost.click()
    expect(store.getSnapshot()).toBe(true)
    root.unmount()
    host.remove()
  })
  it("hides the amount in the collapsed rail", async () => {
    const { host, root } = await render({ wide: false })
    await vi.waitFor(() => expect(host.querySelector("button")).toBeTruthy())
    expect(host.querySelector(".ust-sidebarCost")).toBeNull()
    expect(host.querySelector(".ust-triggerRow")).toBeNull()
    root.unmount()
    host.remove()
  })
  it("hides the amount when sidebarCost is off", async () => {
    const { host, root } = await render({ sidebarCost: () => false })
    await vi.waitFor(() => expect(host.querySelector(".ust-trigger")).toBeTruthy())
    await new Promise((resolve) => setTimeout(resolve, 0))
    expect(host.querySelector(".ust-sidebarCost")).toBeNull()
    root.unmount()
    host.remove()
  })
  it("shows dash on error and hides when stats are disabled", async () => {
    const { host, root } = await render({ summary: errSummary() })
    await vi.waitFor(() => expect(host.querySelector(".ust-sidebarCostMuted")).toBeTruthy())
    expect(host.querySelector(".ust-sidebarCostMuted")!.textContent).toBe("—")
    root.unmount()
    host.remove()
    const host2 = document.createElement("div")
    document.body.appendChild(host2)
    const root2 = createRoot(host2)
    root2.render(jsx(UsageTrigger, { t, store: createOpenStore(), wide: true, summary: okSummary(5, false), sidebarCost: () => true, refreshSeconds: () => 0 } as never))
    await new Promise((resolve) => setTimeout(resolve, 0))
    await new Promise((resolve) => setTimeout(resolve, 0))
    expect(host2.querySelector(".ust-sidebarCost")).toBeNull()
    root2.unmount()
    host2.remove()
  })
  it("shows dash while loading without a tooltip title", async () => {
    const { host, root } = await render({
      summary: () => new Promise<UsageApiResult>(() => {}),
    })
    await vi.waitFor(() => expect(host.querySelector(".ust-sidebarCostMuted")).toBeTruthy())
    const dash = host.querySelector(".ust-sidebarCostMuted")!
    expect(dash.textContent).toBe("—")
    expect(dash.hasAttribute("title")).toBe(false)
    root.unmount()
    host.remove()
  })
})
