import { describe, expect, it } from "vitest"
import {
  DEFAULT_PRICES,
  costOf,
  isPeakHour,
  parsePeakWindows,
  type PriceRow,
  type UsageRecord,
} from "../src/pricing"

const row: PriceRow = {
  model: "deepseek-v4-flash",
  peakHit: 0.1, peakMiss: 3.0, peakOut: 9.0,
  offHit: 0.05, offMiss: 1.5, offOut: 4.5,
}

const rec = (over: Partial<UsageRecord> = {}): UsageRecord => ({
  time: 0, session: "s1", provider: "deepseek", model: "deepseek-v4-flash",
  input: 1000, cacheRead: 0, output: 0, reasoning: 0, cacheWrite: 0,
  ...over,
})

describe("parsePeakWindows", () => {
  it("parses the official default", () => {
    expect(parsePeakWindows("9-12,14-18")).toEqual([[9, 12], [14, 18]])
  })
  it("rejects malformed input", () => {
    expect(parsePeakWindows("9-12,14")).toBeNull()
    expect(parsePeakWindows("")).toBeNull()
    expect(parsePeakWindows("12-9")).toBeNull()
    expect(parsePeakWindows("9-25")).toBeNull()
    expect(parsePeakWindows("abc")).toBeNull()
  })
  it("accepts a single window and full day", () => {
    expect(parsePeakWindows("0-24")).toEqual([[0, 24]])
    expect(parsePeakWindows("9-12")).toEqual([[9, 12]])
  })
})

describe("isPeakHour", () => {
  const w = parsePeakWindows("9-12,14-18")!
  it("marks official peak hours", () => {
    expect(isPeakHour(9, w)).toBe(true)
    expect(isPeakHour(11, w)).toBe(true)
    expect(isPeakHour(14, w)).toBe(true)
    expect(isPeakHour(17, w)).toBe(true)
  })
  it("marks off-peak hours", () => {
    expect(isPeakHour(8, w)).toBe(false)
    expect(isPeakHour(12, w)).toBe(false)
    expect(isPeakHour(13, w)).toBe(false)
    expect(isPeakHour(18, w)).toBe(false)
    expect(isPeakHour(23, w)).toBe(false)
    expect(isPeakHour(0, w)).toBe(false)
  })
})

describe("costOf", () => {
  it("prices cache-miss input at the miss rate", () => {
    const r = rec({ input: 1_000_000, cacheRead: 0 })
    expect(costOf(r, { hit: 0.05, miss: 1.5, out: 4.5 })).toBeCloseTo(1.5)
  })
  // dsh-llm TokenUsage 官方语义：inputTokens 是纯未命中（uncached only），
  // 命中部分单独在 cacheReadTokens。因此即使 cacheRead > input，未命中输入也照常计费。
  it("bills uncached input at the miss rate even when cache hits exist", () => {
    const r = rec({ input: 1_000_000, cacheRead: 1_000_000 })
    expect(costOf(r, { hit: 0.05, miss: 1.5, out: 4.5 })).toBeCloseTo(1.5 + 0.05)
  })
  it("prices output at the out rate (reasoning included, no double count)", () => {
    const r = rec({ input: 0, output: 1_000_000, reasoning: 500_000 })
    expect(costOf(r, { hit: 0.05, miss: 1.5, out: 4.5 })).toBeCloseTo(4.5)
  })
  it("does not bill cache writes by default", () => {
    const r = rec({ input: 0, cacheWrite: 1_000_000 })
    expect(costOf(r, { hit: 0.05, miss: 1.5, out: 4.5 })).toBe(0)
  })
  it("handles partial cache hits (input is uncached-only)", () => {
    const r = rec({ input: 2_000_000, cacheRead: 500_000, output: 500_000 })
    const c = costOf(r, { hit: 0.05, miss: 1.5, out: 4.5 })
    // miss = input 全额（2M），hit = cacheRead（0.5M），out = 0.5M
    expect(c).toBeCloseTo((2e6 / 1e6) * 1.5 + (0.5e6 / 1e6) * 0.05 + (0.5e6 / 1e6) * 4.5)
  })
})

describe("DEFAULT_PRICES", () => {
  it("contains the two official V4 models with peak = 2x off", () => {
    expect(DEFAULT_PRICES.map((p) => p.model)).toEqual(["deepseek-v4-flash", "deepseek-v4-pro"])
    for (const p of DEFAULT_PRICES) {
      expect(p.peakMiss).toBeCloseTo(p.offMiss * 2)
      expect(p.peakOut).toBeCloseTo(p.offOut * 2)
    }
  })
})
