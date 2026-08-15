import { describe, expect, it } from "vitest"
import { createCardModel, parsePriceLines, serializePriceLines, parseWindowsText } from "../src/client/card-model"

function scope(initial: unknown = {}) {
  let value: unknown = initial
  const listeners = new Set<() => void>()
  const emit = () => { for (const l of [...listeners]) l() }
  return {
    getSnapshot: () => ({ status: "ready", value, base: initial, user: undefined, writable: true }),
    subscribe: (l: () => void) => { listeners.add(l); return () => listeners.delete(l) },
    set: async (field: string, v: unknown) => {
      value = { ...(value as object), [field]: v }
      emit()
    },
    unset: async (field: string) => {
      const next = { ...(value as object) }
      delete (next as Record<string, unknown>)[field]
      value = next
      emit()
    },
  }
}

describe("parsePriceLines", () => {
  it("parses official lines", () => {
    const lines = "deepseek-v4-flash 0.10 3.0 9.0 0.05 1.5 4.5\ndeepseek-v4-pro 0.30 9.0 27.0 0.15 4.5 13.5"
    const r = parsePriceLines(lines)
    expect(r).toHaveLength(2)
    expect(r![0]).toEqual({ model: "deepseek-v4-flash", peakHit: 0.1, peakMiss: 3, peakOut: 9, offHit: 0.05, offMiss: 1.5, offOut: 4.5 })
  })
  it("rejects malformed lines", () => {
    expect(parsePriceLines("deepseek-v4-flash 0.10 3.0 9.0 0.05 1.5")).toBeNull()
    expect(parsePriceLines("deepseek-v4-flash 0.10 3.0 9.0 0.05 1.5 -1")).toBeNull()
    expect(parsePriceLines("a 1 2 3 4 5 6\nb 1 2 3 4 5 6")).toBeNull()
  })
  it("accepts empty text as empty list", () => {
    expect(parsePriceLines("")).toEqual([])
  })
})

describe("serializePriceLines", () => {
  it("round-trips", () => {
    const r = parsePriceLines("m1 1 2 3 4 5 6")
    expect(serializePriceLines(r!)).toBe("m1 1 2 3 4 5 6")
  })
})

describe("parseWindowsText", () => {
  it("parses official windows", () => {
    expect(parseWindowsText("9-12,14-18")).toEqual([[9, 12], [14, 18]])
  })
  it("rejects invalid", () => {
    expect(parseWindowsText("9-12,14")).toBeNull()
    expect(parseWindowsText("")).toBeNull()
  })
})

describe("createCardModel", () => {
  it("seeds from the scope value", () => {
    const s = scope({ enabled: false, peakWindows: "9-12,14-18", prices: [{ model: "m1", peakHit: 1, peakMiss: 2, peakOut: 3, offHit: 4, offMiss: 5, offOut: 6 }], retentionDays: 7, refreshSeconds: 8 })
    const m = createCardModel(s as never)
    expect(m.getSnapshot().enabled).toBe(false)
    expect(m.getSnapshot().pricesText).toBe("m1 1 2 3 4 5 6")
    expect(m.getSnapshot().retentionText).toBe("7")
    expect(m.getSnapshot().dirty).toBe(false)
  })
  it("invalid fields block save and mark dirty", async () => {
    const s = scope({})
    const m = createCardModel(s as never)
    m.setWindowsText("bad")
    m.setRefreshText("99999")
    expect(m.getSnapshot().windowsInvalid).toBe(true)
    expect(m.getSnapshot().refreshInvalid).toBe(true)
    expect(m.getSnapshot().dirty).toBe(true)
    await m.save()
    expect(m.getSnapshot().failed).toBe(true)
  })
  it("save writes all fields and normalizes text", async () => {
    const writes: Array<[string, unknown]> = []
    const s = {
      getSnapshot: () => ({ status: "ready", value: {}, base: {}, user: undefined, writable: true }),
      subscribe: () => () => {},
      set: async (f: string, v: unknown) => { writes.push([f, v]) },
      unset: async (f: string) => { writes.push([f, undefined]) },
    }
    const m = createCardModel(s as never)
    m.setPricesText("m1 1 2 3 4 5 6")
    m.setWindowsText("14-18,9-12")
    m.setRetentionText("30")
    m.setRefreshText("10")
    await m.save()
    expect(m.getSnapshot().failed).toBe(false)
    expect(writes).toContainEqual(["enabled", true])
    expect(writes).toContainEqual(["peakWindows", "9-12,14-18"])
    expect(writes).toContainEqual(["prices", [{ model: "m1", peakHit: 1, peakMiss: 2, peakOut: 3, offHit: 4, offMiss: 5, offOut: 6 }]])
    expect(writes).toContainEqual(["retentionDays", 30])
    expect(writes).toContainEqual(["refreshSeconds", 10])
  })
  it("discard reverts edits", () => {
    const s = scope({ enabled: true, peakWindows: "9-12,14-18", prices: [], retentionDays: 0, refreshSeconds: 15 })
    const m = createCardModel(s as never)
    m.setEnabled(false)
    m.setWindowsText("0-24")
    expect(m.getSnapshot().dirty).toBe(true)
    m.discard()
    expect(m.getSnapshot().enabled).toBe(true)
    expect(m.getSnapshot().windowsText).toBe("9-12,14-18")
    expect(m.getSnapshot().dirty).toBe(false)
  })
  it("per-field reset returns to baseline", () => {
    const s = scope({ enabled: true, peakWindows: "9-12,14-18", prices: [], retentionDays: 0, refreshSeconds: 15 })
    const m = createCardModel(s as never)
    m.setEnabled(false)
    m.resetEnabled()
    expect(m.getSnapshot().enabled).toBe(true)
  })
})
