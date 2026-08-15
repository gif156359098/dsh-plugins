// @vitest-environment jsdom
import { describe, expect, it } from "vitest"
import { createRoot } from "react-dom/client"
import { DailyBars, HourlyBars, formatCompactYuan, formatTokens, formatYuan } from "../src/client/charts"

const t = (k: string) => k

const hourly = Array.from({ length: 24 }, (_, hour) => ({
  hour,
  tokens: 0,
  costPeak: hour === 10 ? 3 : 0,
  costOff: hour === 20 ? 1.5 : 0,
}))

describe("format helpers", () => {
  it("formats tokens", () => {
    expect(formatTokens(1_280_000)).toBe("1.28M")
    expect(formatTokens(950)).toBe("950")
    expect(formatTokens(0)).toBe("0")
    expect(formatTokens(1500)).toBe("1.5K")
  })
  it("formats yuan", () => {
    expect(formatYuan(1.623)).toBe("¥1.62")
    expect(formatYuan(0)).toBe("¥0.00")
    expect(formatYuan(12)).toBe("¥12.00")
  })
  it("formats compact yuan", () => {
    expect(formatCompactYuan(3.25)).toBe("¥3.25")
    expect(formatCompactYuan(0)).toBe("¥0.00")
    expect(formatCompactYuan(9999.99)).toBe("¥9999.99")
    expect(formatCompactYuan(10000)).toBe("¥1万")
    expect(formatCompactYuan(12345.67)).toBe("¥1.2万")
    expect(formatCompactYuan(123456789)).toBe("¥1.2亿")
  })
})

describe("HourlyBars", () => {
  it("renders 24 bars with peak strips", async () => {
    const host = document.createElement("div")
    document.body.appendChild(host)
    const root = createRoot(host)
    root.render(HourlyBars({ rows: hourly, windows: [[9, 12], [14, 18]], t }) as never)
    await new Promise((resolve) => setTimeout(resolve, 0))
    const svg = host.querySelector("svg")!
    expect(svg).toBeTruthy()
    expect(svg.querySelectorAll("rect[data-hour]").length).toBe(24)
    expect(svg.querySelectorAll("rect[data-peak]").length).toBe(2)
    expect(svg.querySelector("rect[data-hour=\"10\"]")!.getAttribute("fill")).toMatch(/65|118|230/)
    root.unmount()
    host.remove()
  })
})

describe("DailyBars", () => {
  it("renders one stacked bar per day", async () => {
    const host = document.createElement("div")
    document.body.appendChild(host)
    const root = createRoot(host)
    const rows = [{ day: "2026-08-13", requests: 1, tokens: 10, costPeak: 2, costOff: 1 }]
    root.render(DailyBars({ rows, t }) as never)
    await new Promise((resolve) => setTimeout(resolve, 0))
    expect(host.querySelectorAll("g[data-day]").length).toBe(1)
    root.unmount()
    host.remove()
  })
})
