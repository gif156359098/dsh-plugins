import { describe, expect, it } from "vitest"
import { usageApi } from "../src/client/usage-api"

const summaryValue = {
  totals: { requests: 1, inputHit: 0, inputMiss: 0, output: 0, tokens: 0, costPeak: 0, costOff: 0, cost: 0, models: 0 },
  byModel: [],
  daily: [],
  hourly: [],
  meta: { enabled: true, unPricedModels: [], corruptedCount: 0, since: null },
}

describe("usageApi", () => {
  it("calls through to the patched usage domain", async () => {
    let called = false
    const api = { usage: { summary: async (payload: unknown) => { called = true; return { ok: true, value: summaryValue } } } }
    const r = await usageApi(api).summary({ range: "today" })
    expect(called).toBe(true)
    expect(r.ok).toBe(true)
  })
  it("unwraps the real WebApiClient envelope { rpcId, result } (regression: dashboard crashed on r.error.code)", async () => {
    const api = { usage: { summary: async () => ({ rpcId: "r1", result: { ok: true, value: summaryValue } }) } }
    const r = await usageApi(api).summary({ range: "today" })
    expect(r.ok).toBe(true)
    if (r.ok) expect(r.value.totals.requests).toBe(1)
  })
  it("maps envelope ok:false to the narrow error shape", async () => {
    const api = { usage: { summary: async () => ({ rpcId: "r1", result: { ok: false, error: { code: "usage-stats-unavailable", message: "x" } } }) } }
    const r = await usageApi(api).summary({ range: "today" })
    expect(r.ok).toBe(false)
    if (!r.ok) expect(r.error.code).toBe("usage-stats-unavailable")
  })
  it("degrades malformed responses to a transport error instead of crashing", async () => {
    const api = { usage: { summary: async () => ({ rpcId: "r1", result: { ok: true } }) } }
    const r = await usageApi(api).summary({ range: "today" })
    expect(r.ok).toBe(false)
    if (!r.ok) expect(r.error.code).toBe("transport")
  })
  it("passes through ok:false results", async () => {
    const api = { usage: { summary: async () => ({ ok: false, error: { code: "usage-stats-unavailable", message: "x" } }) } }
    const r = await usageApi(api).summary({ range: "all" })
    expect(r.ok).toBe(false)
    if (!r.ok) expect(r.error.code).toBe("usage-stats-unavailable")
  })
  it("wraps transport throws", async () => {
    const api = { usage: { summary: async () => { throw new Error("network") } } }
    const r = await usageApi(api).summary({ range: "today" })
    expect(r.ok).toBe(false)
    if (!r.ok) expect(r.error.code).toBe("transport")
  })
  it("returns unavailable when the usage domain is missing (unpatched CLI)", async () => {
    const r = await usageApi({}).summary({ range: "today" })
    expect(r.ok).toBe(false)
    if (!r.ok) expect(r.error.code).toBe("usage-stats-unavailable")
  })
})
