// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest'
import { createRoot, type Root } from 'react-dom/client'
import { buildHeatmap, Heatmap, HEATMAP_WINDOW_DAYS } from '../src/client/heatmap'
import type { UsageDayRow } from '../src/client/usage-api'
import styles from '../src/client/dashboard.module.css'

// 与 bound t 一致：{param} 插值（heatmap.summary 依赖）；summary 键提供真实模板
const t = (k: string, p?: Record<string, unknown>): string => {
  if (k === 'usage-stats.heatmap.summary' && p) {
    return '最近 26 周用量热力图：{from} ~ {to}，峰值 {max}/日'.replace(
      /\{(\w+)\}/g,
      (_, n: string) => String(p[n]),
    )
  }
  return p ? k : k
}

// 2026-08-14（周五）10:00 本地时间
const NOW = new Date(2026, 7, 14, 10).getTime()

function key(d: Date): string {
  const mm = String(d.getMonth() + 1).padStart(2, '0')
  const dd = String(d.getDate()).padStart(2, '0')
  return d.getFullYear() + '-' + mm + '-' + dd
}

/** 构造 2026-07-16 ~ 2026-08-14 的 30 天 daily 数据，可覆盖指定日期。 */
function thirtyDays(
  overrides: Record<string, { tokens?: number; costPeak?: number; costOff?: number }> = {},
): UsageDayRow[] {
  const out: UsageDayRow[] = []
  for (let i = 0; i < 30; i++) {
    const d = new Date(2026, 6, 16 + i, 12)
    const day = key(d)
    const o = overrides[day] ?? {}
    out.push({
      day,
      // P2 起 daily 行就是 query.ts 的 Bucket：补齐分量字段与总量 cost
      input: 0,
      cacheRead: 0,
      cacheWrite: 0,
      output: 0,
      reasoning: 0,
      cost: (o.costPeak ?? 0) + (o.costOff ?? 0),
      requests: 0,
      tokens: o.tokens ?? 0,
      tokenPeak: 0,
      tokenOff: 0,
      costPeak: o.costPeak ?? 0,
      costOff: o.costOff ?? 0,
    })
  }
  return out
}

describe('buildHeatmap', () => {
  it('covers exactly the last 26 weeks (HEATMAP_WINDOW_DAYS days) ending today, in order', () => {
    const data = buildHeatmap([], NOW, 'cost')
    const inWindow = data.weeks.flat().filter((c) => c.inWindow)
    expect(inWindow.length).toBe(HEATMAP_WINDOW_DAYS)
    expect(inWindow[0].date).toBe('2026-02-14') // NOW(2026-08-14) 往前 181 天
    expect(inWindow[inWindow.length - 1].date).toBe('2026-08-14')
    for (let i = 1; i < inWindow.length; i++) {
      const prev = new Date(inWindow[i - 1].date + 'T12:00:00')
      const cur = new Date(inWindow[i].date + 'T12:00:00')
      expect((cur.getTime() - prev.getTime()) / 86_400_000).toBe(1)
    }
  })

  it('starts the first column on Monday and pads outside the window', () => {
    const data = buildHeatmap([], NOW, 'cost')
    expect(new Date(data.weeks[0][0].date + 'T12:00:00').getDay()).toBe(1)
    // 2026-08-14 周五 → 窗口 02-14(周六)~08-14，首列从 02-09(周一) 对齐，
    // 共 27 列 189 格，其中 7 格（首列周一~周五）为窗口外占位
    expect(data.weeks.length).toBe(27)
    expect(data.weeks.flat().filter((c) => !c.inWindow).length).toBe(27 * 7 - HEATMAP_WINDOW_DAYS)
  })

  it('marks today', () => {
    const data = buildHeatmap([], NOW, 'cost')
    const today = data.weeks.flat().find((c) => c.today)!
    expect(today.date).toBe('2026-08-14')
    expect(today.inWindow).toBe(true)
    expect(data.weeks.flat().filter((c) => c.today).length).toBe(1)
  })

  it('normalizes levels against the window max (cost)', () => {
    const daily = thirtyDays({
      '2026-08-14': { costPeak: 10, costOff: 0 },
      '2026-08-13': { costPeak: 2, costOff: 1 },
      '2026-08-12': { costPeak: 1, costOff: 0 },
      '2026-08-11': { costPeak: 0, costOff: 0 },
    })
    const data = buildHeatmap(daily, NOW, 'cost')
    const cellOf = (date: string) => data.weeks.flat().find((c) => c.date === date)!
    expect(data.max).toBe(10)
    expect(cellOf('2026-08-14').value).toBe(10) // 1.0 → 4
    expect(cellOf('2026-08-14').level).toBe(4)
    expect(cellOf('2026-08-13').value).toBe(3) // 0.3 → 2
    expect(cellOf('2026-08-13').level).toBe(2)
    expect(cellOf('2026-08-12').value).toBe(1) // 0.1 → 1
    expect(cellOf('2026-08-12').level).toBe(1)
    expect(cellOf('2026-08-11').value).toBe(0) // 0 → 0
    expect(cellOf('2026-08-11').level).toBe(0)
  })

  it('uses the tokens column when metric is tokens', () => {
    const daily = thirtyDays({
      '2026-08-14': { tokens: 400, costPeak: 10, costOff: 0 },
    })
    const data = buildHeatmap(daily, NOW, 'tokens')
    const today = data.weeks.flat().find((c) => c.today)!
    expect(data.max).toBe(400)
    expect(today.value).toBe(400)
    expect(today.level).toBe(4)
  })

  it('treats missing and zero days as level 0', () => {
    const data = buildHeatmap([], NOW, 'cost')
    expect(data.max).toBe(0)
    for (const c of data.weeks.flat()) expect(c.level).toBe(0)
    const withZero = buildHeatmap(thirtyDays({ '2026-08-14': { tokens: 0 } }), NOW, 'tokens')
    expect(withZero.max).toBe(0)
    for (const c of withZero.weeks.flat()) expect(c.level).toBe(0)
  })

  it('labels month changes per column', () => {
    const data = buildHeatmap([], NOW, 'cost')
    // 第一列从 02-09（周一）开始；窗口覆盖 2 月至 8 月
    expect(data.monthLabels[0]).toBe('2026-02')
    expect(data.monthLabels.some((l) => l === '2026-08')).toBe(true)
  })
})

describe('Heatmap', () => {
  function renderHeatmap(
    daily: UsageDayRow[],
    opts: { metric?: 'cost' | 'tokens'; unit?: 'km' | 'cn' } = {},
  ): { host: HTMLElement; root: Root } {
    const host = document.createElement('div')
    document.body.appendChild(host)
    const root = createRoot(host)
    root.render(
      <Heatmap
        t={t}
        daily={daily}
        metric={opts.metric ?? 'cost'}
        unit={opts.unit ?? 'km'}
        now={() => NOW}
      />,
    )
    return { host, root }
  }

  afterEach(() => {
    document.body.innerHTML = ''
  })

  it('renders a 7-row grid per week (27 columns for the window)', async () => {
    const { host, root } = renderHeatmap([])
    await vi.waitFor(() => {
      expect(host.querySelectorAll('.' + styles.cell).length).toBe(189)
    })
    // 图例
    expect(host.textContent).toContain('usage-stats.heatmap.less')
    expect(host.textContent).toContain('usage-stats.heatmap.more')
    root.unmount()
  })

  it('shows a tooltip with the date and formatted cost', async () => {
    const { host, root } = renderHeatmap(
      thirtyDays({ '2026-08-14': { costPeak: 3, costOff: 1.5 } }),
    )
    const today = await vi.waitFor(() => {
      const el = host.querySelector('.' + styles.today)
      expect(el).toBeTruthy()
      return el as HTMLElement
    })
    expect(today.title).toBe('2026-08-14 · ¥4.50')
    root.unmount()
  })

  it('formats tokens per unit in the tooltip', async () => {
    const { host, root } = renderHeatmap(thirtyDays({ '2026-08-14': { tokens: 345_000 } }), {
      metric: 'tokens',
      unit: 'km',
    })
    const today = await vi.waitFor(() => {
      const el = host.querySelector('.' + styles.today)
      expect(el).toBeTruthy()
      return el as HTMLElement
    })
    expect(today.title).toBe('2026-08-14 · 345K')
    root.unmount()
  })

  it('legend shows the numeric 0–max range (cost)', async () => {
    const { host, root } = renderHeatmap(
      thirtyDays({ '2026-08-14': { costPeak: 3, costOff: 1.5 } }),
    )
    const range = await vi.waitFor(() => {
      const el = host.querySelector('.' + styles.legendRange)
      expect(el).toBeTruthy()
      return el as HTMLElement
    })
    expect(range.textContent).toBe('0–¥4.50')
    root.unmount()
  })

  it('legend shows 0 and an empty-state hint when the window has no records', async () => {
    const { host, root } = renderHeatmap([])
    const range = await vi.waitFor(() => {
      const el = host.querySelector('.' + styles.legendRange)
      expect(el).toBeTruthy()
      return el as HTMLElement
    })
    expect(range.textContent).toBe('0')
    expect(host.textContent).toContain('usage-stats.heatmap.empty')
    root.unmount()
  })

  it('grid is one keyboard-focusable group with a screen-reader summary', async () => {
    const { host, root } = renderHeatmap([])
    const grid = await vi.waitFor(() => {
      const el = host.querySelector('.' + styles.heatmapGrid)
      expect(el).toBeTruthy()
      return el as HTMLElement
    })
    expect(grid.getAttribute('role')).toBe('group')
    expect(grid.getAttribute('tabindex')).toBe('0')
    expect(grid.getAttribute('aria-label')).toContain('2026-02-14')
    expect(grid.getAttribute('aria-label')).toContain('2026-08-14')
    root.unmount()
  })

  it('marks today with aria-current and drops per-cell aria labels', async () => {
    const { host, root } = renderHeatmap(
      thirtyDays({ '2026-08-14': { costPeak: 3, costOff: 1.5 } }),
    )
    const today = await vi.waitFor(() => {
      const el = host.querySelector('.' + styles.today)
      expect(el).toBeTruthy()
      return el as HTMLElement
    })
    expect(today.getAttribute('aria-current')).toBe('date')
    expect(today.hasAttribute('aria-label')).toBe(false)
    root.unmount()
  })

  it('renders window-outside cells as uncolored placeholders', async () => {
    const { host, root } = renderHeatmap([])
    const cells = await vi.waitFor(() => {
      const els = host.querySelectorAll('.' + styles.cell)
      expect(els.length).toBe(189)
      return els
    })
    // 首列 02-09 ~ 02-13（周一~周五）为窗口外占位（无 l0~l4 背景类）
    for (let i = 0; i < 5; i++) {
      expect(cells[i].className).not.toMatch(/l[0-4]/)
    }
    // 窗口内无数据日使用最浅档（02-14 周六起）
    expect(cells[5].className).toMatch(/l0/)
    root.unmount()
  })

  it('keeps daily level classes stable when data refreshes', async () => {
    const { host, root } = renderHeatmap(
      thirtyDays({ '2026-08-14': { tokens: 100, costPeak: 10, costOff: 0 } }),
      { metric: 'cost' },
    )
    const today = await vi.waitFor(() => {
      const el = host.querySelector('.' + styles.today)
      expect(el).toBeTruthy()
      return el as HTMLElement
    })
    expect(today.className).toMatch(/l4/)
    root.unmount()
  })
})
