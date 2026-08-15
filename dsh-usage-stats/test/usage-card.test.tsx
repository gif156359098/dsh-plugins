// @vitest-environment jsdom
import { describe, expect, it, vi } from "vitest"
import { createRoot } from "react-dom/client"
import { jsx } from "react/jsx-runtime"
import { createCardModel } from "../src/client/card-model"
import { UsageCard } from "../src/client/usage-card"
import { ensureCardStyles } from "../src/client/card-styles"

const t = (k: string) => k

function scope(initial: unknown = {}) {
  let value: unknown = initial
  const listeners = new Set<() => void>()
  const emit = () => { for (const l of [...listeners]) l() }
  return {
    getSnapshot: () => ({ status: "ready", value, base: initial, user: undefined, writable: true }),
    subscribe: (l: () => void) => { listeners.add(l); return () => listeners.delete(l) },
    set: async (f: string, v: unknown) => { value = { ...(value as object), [f]: v }; emit() },
    unset: async (f: string) => { const n = { ...(value as object) }; delete (n as Record<string, unknown>)[f]; value = n; emit() },
  }
}

describe("UsageCard", () => {
  it("renders official card chrome with fields", async () => {
    ensureCardStyles()
    const host = document.createElement("div")
    document.body.appendChild(host)
    const root = createRoot(host)
    const model = createCardModel(scope({ enabled: true, peakWindows: "9-12,14-18", prices: [], retentionDays: 0, refreshSeconds: 15 }) as never)
    root.render(jsx(UsageCard, { t, model }) as never)
    await new Promise((res) => setTimeout(res, 0))
    const card = host.querySelector("li.ust-card")!
    expect(card).toBeTruthy()
    // official cards are collapsed by default; expand before asserting fields
    ;(host.querySelector(".ust-cardHead") as HTMLButtonElement).click()
    await new Promise((res) => setTimeout(res, 0))
    expect(host.querySelector("input[type=checkbox]")).toBeTruthy()
    expect(host.querySelector("textarea")).toBeTruthy()
    expect(host.querySelectorAll("input[type=number]").length).toBe(2)
    const save = host.querySelector(".ust-save") as HTMLButtonElement
    expect(save.disabled).toBe(true)
    root.unmount()
    host.remove()
  })
  it("save becomes enabled on edit and writes through the model", async () => {
    const host = document.createElement("div")
    document.body.appendChild(host)
    const root = createRoot(host)
    const model = createCardModel(scope({ enabled: true, peakWindows: "9-12,14-18", prices: [], retentionDays: 0, refreshSeconds: 15 }) as never)
    root.render(jsx(UsageCard, { t, model }) as never)
    await new Promise((res) => setTimeout(res, 0))
    ;(host.querySelector(".ust-cardHead") as HTMLButtonElement).click()
    await new Promise((res) => setTimeout(res, 0))
    const textarea = host.querySelector("textarea") as HTMLTextAreaElement
    const setter = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")!.set!
    setter.call(textarea, "m1 1 2 3 4 5 6")
    textarea.dispatchEvent(new Event("input", { bubbles: true }))
    await vi.waitFor(() => {
      expect((host.querySelector(".ust-save") as HTMLButtonElement).disabled).toBe(false)
    })
    const save = host.querySelector(".ust-save") as HTMLButtonElement
    save.click()
    await new Promise((res) => setTimeout(res, 0))
    expect(model.getSnapshot().dirty).toBe(false)
    root.unmount()
    host.remove()
  })
})