// @vitest-environment jsdom
import { describe, expect, it } from "vitest"
import { createRoot } from "react-dom/client"
import { createOpenStore } from "../src/client/open-store"
import { UsageTrigger } from "../src/client/trigger"

const t = (k: string) => k

describe("UsageTrigger", () => {
  it("renders a labeled button and toggles the store on click", async () => {
    const host = document.createElement("div")
    document.body.appendChild(host)
    const store = createOpenStore()
    const root = createRoot(host)
    root.render(UsageTrigger({ t, store, wide: true } as never))
    // React 18.3 defers the initial createRoot render to the scheduler (macrotask)
    await new Promise((resolve) => setTimeout(resolve, 0))
    const btn = host.querySelector("button")!
    expect(btn.textContent).toContain("usage-stats.open")
    expect(btn.getAttribute("aria-label")).toBe("usage-stats.open")
    expect(store.getSnapshot()).toBe(false)
    btn.click()
    expect(store.getSnapshot()).toBe(true)
    btn.click()
    expect(store.getSnapshot()).toBe(false)
    root.unmount()
    host.remove()
  })
})
