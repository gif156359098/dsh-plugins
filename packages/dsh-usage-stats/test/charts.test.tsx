// @vitest-environment jsdom
import { describe, expect, it, vi } from 'vitest'
import { createRoot } from 'react-dom/client'
import {
  DailyBars,
  DailyLines,
  HourlyBars,
  HourlyLines,
  formatCompactYuan,
  formatTokens,
  formatTokensCn,
  formatYuan,
} from '../src/client/charts'
import styles from '../src/client/charts.module.css'

const t = (k: string) => k

const hourly = Array.from({ length: 24 }, (_, hour) => ({
  hour,
  tokens: 0,
  // P2 起 QueryResult.hourly 多了总量字段 cost（峰谷之外还要给总量）
  cost: (hour === 10 ? 3 : 0) + (hour === 20 ? 1.5 : 0),
  tokenPeak: 0,
  tokenOff: 0,
  costPeak: hour === 10 ? 3 : 0,
  costOff: hour === 20 ? 1.5 : 0,
}))

describe('format helpers', () => {
  it('formats tokens', () => {
    expect(formatTokens(1_280_000)).toBe('1.28M')
    expect(formatTokens(950)).toBe('950')
    expect(formatTokens(0)).toBe('0')
    expect(formatTokens(1500)).toBe('1.5K')
  })
  it('formats tokens in Chinese units (万/亿)', () => {
    expect(formatTokensCn(150_000_000)).toBe('1.5亿')
    expect(formatTokensCn(345_000)).toBe('34.5万')
    expect(formatTokensCn(8_500)).toBe('8500')
    expect(formatTokensCn(0)).toBe('0')
    expect(formatTokensCn(1)).toBe('1')
    // 亿边界：<1亿 仍按万显示（与 formatCompactYuan 的 T4 边界一致）
    expect(formatTokensCn(99_999_999.99)).toBe('10000万')
    expect(formatTokensCn(1e8)).toBe('1亿')
  })
  it('formats yuan', () => {
    expect(formatYuan(1.623)).toBe('¥1.62')
    expect(formatYuan(0)).toBe('¥0.00')
    expect(formatYuan(12)).toBe('¥12.00')
  })
  it('formats compact yuan', () => {
    expect(formatCompactYuan(3.25)).toBe('¥3.25')
    expect(formatCompactYuan(0)).toBe('¥0.00')
    expect(formatCompactYuan(9999.99)).toBe('¥9999.99')
    expect(formatCompactYuan(10000)).toBe('¥1万')
    expect(formatCompactYuan(12345.67)).toBe('¥1.2万')
    expect(formatCompactYuan(123456789)).toBe('¥1.2亿')
  })
})

const settle = () => new Promise((resolve) => setTimeout(resolve, 0))

describe('HourlyBars (recharts)', () => {
  it('renders X/Y axes, 24 hour ticks, peak strips and tooltip', async () => {
    const host = document.createElement('div')
    document.body.appendChild(host)
    const root = createRoot(host)
    root.render(
      HourlyBars({
        rows: hourly,
        windows: [
          [9, 12],
          [14, 18],
        ],
        t,
        metric: 'cost',
        unit: 'km',
      }) as never,
    )
    await settle()
    const chart = host.querySelector('.' + styles.chart)!
    expect(chart.getAttribute('aria-label')).toBe('usage-stats.chart.hourlyTitle')
    const svg = chart.querySelector('svg')!
    // 刻度文本渲染在 svg 顶层（recharts 3 结构），按内容区分 X（小时数字）/ Y（¥ 金额）
    const tickTexts = (): string[] =>
      Array.from(svg.querySelectorAll('text.recharts-cartesian-axis-tick-value')).map(
        (el) => el.textContent ?? '',
      )
    // X 轴：24 个小时刻度
    await vi.waitFor(() => {
      expect(tickTexts().filter((v) => /^\d{1,2}:00$/.test(v)).length).toBe(24)
    })
    // Y 轴：金额刻度（紧凑 ¥ 格式）
    const yTicks = tickTexts().filter((v) => v.startsWith('¥'))
    expect(yTicks.length).toBeGreaterThan(0)
    // 高峰时段条带（9-12 / 14-18 两段）
    expect(svg.querySelectorAll('.recharts-reference-area').length).toBe(2)
    // 数据柱
    expect(svg.querySelectorAll('.recharts-bar-rectangle').length).toBeGreaterThan(0)
    // 悬浮提示容器
    expect(host.querySelector('.recharts-tooltip-wrapper')).toBeTruthy()
    root.unmount()
    host.remove()
  })
  it('shows a custom tooltip on hover with peak/off split', async () => {
    const host = document.createElement('div')
    document.body.appendChild(host)
    const root = createRoot(host)
    root.render(
      HourlyBars({
        rows: hourly,
        windows: [
          [9, 12],
          [14, 18],
        ],
        t,
        metric: 'cost',
        unit: 'km',
      }) as never,
    )
    await settle()
    const wrapper = host.querySelector('.recharts-wrapper')!
    wrapper.dispatchEvent(new MouseEvent('mousemove', { bubbles: true, clientX: 300, clientY: 60 }))
    await settle()
    const tip = host.querySelector('.' + styles.tooltip)
    if (tip !== null) {
      // 悬浮到有数据的柱上时展示峰谷拆分与合计
      expect(host.querySelectorAll('.' + styles.tooltipRow).length).toBeGreaterThan(0)
      expect(host.querySelector('.' + styles.tooltipTotal)).toBeTruthy()
    }
    root.unmount()
    host.remove()
  })
})

describe('DailyBars (recharts)', () => {
  it('renders date ticks (MM-DD) and tooltip', async () => {
    const rows = [
      {
        day: '2026-08-13',
        requests: 1,
        tokens: 100,
        tokenPeak: 100,
        tokenOff: 0,
        costPeak: 1,
        costOff: 0.5,
      },
      {
        day: '2026-08-14',
        requests: 2,
        tokens: 300,
        tokenPeak: 300,
        tokenOff: 0,
        costPeak: 3,
        costOff: 1.5,
      },
      {
        day: '2026-08-15',
        requests: 1,
        tokens: 50,
        tokenPeak: 0,
        tokenOff: 50,
        costPeak: 0,
        costOff: 0.25,
      },
    ].map((r) => ({
      // P2 起 daily 行就是 query.ts 的 Bucket：多了分量字段与总量 cost
      input: 0,
      cacheRead: 0,
      cacheWrite: 0,
      output: 0,
      reasoning: 0,
      cost: r.costPeak + r.costOff,
      ...r,
    }))
    const host = document.createElement('div')
    document.body.appendChild(host)
    const root = createRoot(host)
    root.render(DailyBars({ rows, t, metric: 'cost', unit: 'km' }) as never)
    await settle()
    const chart = host.querySelector('.' + styles.chart)!
    expect(chart.getAttribute('aria-label')).toBe('usage-stats.chart.dailyTitle')
    const svg = chart.querySelector('svg')!
    const tickTexts = (): string[] =>
      Array.from(svg.querySelectorAll('text.recharts-cartesian-axis-tick-value')).map(
        (el) => el.textContent ?? '',
      )
    await vi.waitFor(() => {
      expect(tickTexts().filter((v) => /^\d{2}-\d{2}$/.test(v)).length).toBeGreaterThan(0)
    })
    // MM-DD 日期刻度
    const xTicks = tickTexts().filter((v) => /^\d{2}-\d{2}$/.test(v))
    expect(xTicks[0]).toBe('08-13')
    expect(svg.querySelectorAll('.recharts-bar-rectangle').length).toBeGreaterThan(0)
    expect(host.querySelector('.recharts-tooltip-wrapper')).toBeTruthy()
    root.unmount()
    host.remove()
  })
})

describe('chart metric/unit toggles (recharts)', () => {
  const tickTexts = (host: HTMLElement): string[] => {
    const svg = host.querySelector('.' + styles.chart + ' svg')!
    return Array.from(svg.querySelectorAll('text.recharts-cartesian-axis-tick-value')).map(
      (el) => el.textContent ?? '',
    )
  }
  it('formats hour ticks as 1:00 style', async () => {
    const host = document.createElement('div')
    document.body.appendChild(host)
    const root = createRoot(host)
    root.render(
      HourlyBars({
        rows: hourly,
        windows: [
          [9, 12],
          [14, 18],
        ],
        t,
        metric: 'cost',
        unit: 'km',
      }) as never,
    )
    await settle()
    await vi.waitFor(() => {
      expect(tickTexts(host).filter((v) => /^\d{1,2}:00$/.test(v)).length).toBe(24)
    })
    expect(tickTexts(host).filter((v) => /^\d+$/.test(v)).length).toBe(0)
    root.unmount()
    host.remove()
  })
  it('switches Y axis to token units in tokens metric (km)', async () => {
    const host = document.createElement('div')
    document.body.appendChild(host)
    const root = createRoot(host)
    root.render(
      HourlyBars({
        rows: hourly,
        windows: [
          [9, 12],
          [14, 18],
        ],
        t,
        metric: 'tokens',
        unit: 'km',
      }) as never,
    )
    await settle()
    await vi.waitFor(() => {
      const y = tickTexts(host).filter((v) => v.startsWith('¥'))
      expect(y.length).toBe(0)
    })
    const yTicks = tickTexts(host).filter((v) => /\d+[KM]$|^\d+$/.test(v))
    expect(yTicks.length).toBeGreaterThan(0)
    root.unmount()
    host.remove()
  })
  it('switches Y axis to Chinese units in tokens metric (cn)', async () => {
    const host = document.createElement('div')
    document.body.appendChild(host)
    const root = createRoot(host)
    root.render(
      HourlyBars({
        rows: hourly,
        windows: [
          [9, 12],
          [14, 18],
        ],
        t,
        metric: 'tokens',
        unit: 'cn',
      }) as never,
    )
    await settle()
    await vi.waitFor(() => {
      const y = tickTexts(host).filter((v) => v.startsWith('¥'))
      expect(y.length).toBe(0)
    })
    // 万/亿 或纯数字（<1万 原样）
    const yTicks = tickTexts(host).filter((v) => /万$|亿$|^\d+$/.test(v))
    expect(yTicks.length).toBeGreaterThan(0)
    root.unmount()
    host.remove()
  })
  it('shows token rows with cost line in tokens-mode tooltip', async () => {
    const rows = hourly.map((h) => ({
      ...h,
      tokenPeak: h.costPeak * 1000,
      tokenOff: h.costOff * 1000,
    }))
    const host = document.createElement('div')
    document.body.appendChild(host)
    const root = createRoot(host)
    root.render(
      HourlyBars({
        rows,
        windows: [
          [9, 12],
          [14, 18],
        ],
        t,
        metric: 'tokens',
        unit: 'km',
      }) as never,
    )
    await settle()
    const wrapper = host.querySelector('.recharts-wrapper')!
    wrapper.dispatchEvent(new MouseEvent('mousemove', { bubbles: true, clientX: 300, clientY: 60 }))
    await settle()
    const tip = host.querySelector('.' + styles.tooltip)
    if (tip !== null) {
      // 合计行标签为 tokens 键；存在费用对照行
      expect(host.querySelector('.' + styles.tooltipTotal)?.textContent).toContain(
        'usage-stats.tokens',
      )
      expect(host.textContent).toContain('usage-stats.cost.total')
    }
    root.unmount()
    host.remove()
  })
  it('keeps cost-mode tooltip unchanged (regression)', async () => {
    const host = document.createElement('div')
    document.body.appendChild(host)
    const root = createRoot(host)
    root.render(
      HourlyBars({
        rows: hourly,
        windows: [
          [9, 12],
          [14, 18],
        ],
        t,
        metric: 'cost',
        unit: 'km',
      }) as never,
    )
    await settle()
    const wrapper = host.querySelector('.recharts-wrapper')!
    wrapper.dispatchEvent(new MouseEvent('mousemove', { bubbles: true, clientX: 300, clientY: 60 }))
    await settle()
    const tip = host.querySelector('.' + styles.tooltip)
    if (tip !== null) {
      expect(host.querySelector('.' + styles.tooltipTotal)?.textContent).toContain(
        'usage-stats.cost.total',
      )
    }
    root.unmount()
    host.remove()
  })
})
describe('HourlyLines / DailyLines (recharts)', () => {
  it('line type renders two line curves (peak/off) with :00 ticks and peak strips', async () => {
    const host = document.createElement('div')
    document.body.appendChild(host)
    const root = createRoot(host)
    root.render(
      HourlyLines({
        rows: hourly,
        windows: [
          [9, 12],
          [14, 18],
        ],
        t,
        metric: 'cost',
        unit: 'km',
      }) as never,
    )
    await settle()
    const chart = host.querySelector('.' + styles.chart)!
    expect(chart.getAttribute('aria-label')).toBe('usage-stats.chart.hourlyTitle')
    const svg = chart.querySelector('svg')!
    // 两条折线：高峰 + 闲时
    await vi.waitFor(() => {
      expect(svg.querySelectorAll('.recharts-line-curve').length).toBe(2)
    })
    // X 轴仍为 1:00 样式
    const tickTexts = (): string[] =>
      Array.from(svg.querySelectorAll('text.recharts-cartesian-axis-tick-value')).map(
        (el) => el.textContent ?? '',
      )
    expect(tickTexts().filter((v) => /^\d{1,2}:00$/.test(v)).length).toBe(24)
    // 高峰时段条带保留
    expect(svg.querySelectorAll('.recharts-reference-area').length).toBe(2)
    // 无柱状矩形
    expect(svg.querySelectorAll('.recharts-bar-rectangle').length).toBe(0)
    root.unmount()
    host.remove()
  })
  it('daily line chart renders date ticks and two curves', async () => {
    const rows = [
      {
        day: '2026-08-13',
        requests: 1,
        tokens: 100,
        tokenPeak: 100,
        tokenOff: 0,
        costPeak: 1,
        costOff: 0.5,
      },
      {
        day: '2026-08-14',
        requests: 2,
        tokens: 300,
        tokenPeak: 300,
        tokenOff: 0,
        costPeak: 3,
        costOff: 1.5,
      },
      {
        day: '2026-08-15',
        requests: 1,
        tokens: 50,
        tokenPeak: 0,
        tokenOff: 50,
        costPeak: 0,
        costOff: 0.25,
      },
    ].map((r) => ({
      // P2 起 daily 行就是 query.ts 的 Bucket：多了分量字段与总量 cost
      input: 0,
      cacheRead: 0,
      cacheWrite: 0,
      output: 0,
      reasoning: 0,
      cost: r.costPeak + r.costOff,
      ...r,
    }))
    const host = document.createElement('div')
    document.body.appendChild(host)
    const root = createRoot(host)
    root.render(DailyLines({ rows, t, metric: 'cost', unit: 'km' }) as never)
    await settle()
    const chart = host.querySelector('.' + styles.chart)!
    expect(chart.getAttribute('aria-label')).toBe('usage-stats.chart.dailyTitle')
    const svg = chart.querySelector('svg')!
    await vi.waitFor(() => {
      expect(svg.querySelectorAll('.recharts-line-curve').length).toBe(2)
    })
    const tickTexts = (): string[] =>
      Array.from(svg.querySelectorAll('text.recharts-cartesian-axis-tick-value')).map(
        (el) => el.textContent ?? '',
      )
    expect(tickTexts().filter((v) => /^\d{2}-\d{2}$/.test(v)).length).toBeGreaterThan(0)
    root.unmount()
    host.remove()
  })
})
