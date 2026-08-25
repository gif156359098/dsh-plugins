// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest'
import { createRoot } from 'react-dom/client'
import { Dashboard } from '../src/client/dashboard'
import { createOpenStore } from '../src/client/open-store'
import { createCardModel, type CardModel, type ConfigBackend } from '../src/client/card-model'
import { createSummaryStore } from '../src/client/summary-store'
import { createPrefsStore, type PrefsStore } from '../src/client/prefs-store'
import type { Range, UsageApiResult, UsageSummary } from '../src/client/usage-api'
import styles from '../src/client/dashboard.module.css'
import chartStyles from '../src/client/charts.module.css'
import cardStyles from '../src/client/usage-card.module.css'

const t = (k: string) => k

const empty: UsageSummary = {
  totals: {
    requests: 0,
    inputHit: 0,
    inputMiss: 0,
    output: 0,
    tokens: 0,
    costPeak: 0,
    costOff: 0,
    cost: 0,
    models: 0,
  },
  byModel: [],
  daily: [],
  hourly: Array.from({ length: 24 }, (_, hour) => ({
    hour,
    tokens: 0,
    tokenPeak: 0,
    tokenOff: 0,
    costPeak: 0,
    costOff: 0,
  })),
  meta: { enabled: true, unPricedModels: [], corruptedCount: 0, since: null },
}

// Non-empty fixture for the full-page render test (empty data renders the
// empty state instead of the cards, per the design).
const sample: UsageSummary = {
  totals: {
    requests: 1,
    inputHit: 100,
    inputMiss: 200,
    output: 300,
    tokens: 600,
    costPeak: 3,
    costOff: 1.5,
    cost: 4.5,
    models: 1,
  },
  byModel: [
    {
      model: 'deepseek-v4-flash',
      requests: 1,
      inputHit: 100,
      inputMiss: 200,
      output: 300,
      tokens: 600,
      costPeak: 3,
      costOff: 1.5,
      cost: 4.5,
    },
  ],
  daily: [
    {
      day: '2026-08-14',
      requests: 1,
      tokens: 600,
      tokenPeak: 600,
      tokenOff: 0,
      costPeak: 3,
      costOff: 1.5,
    },
  ],
  hourly: Array.from({ length: 24 }, (_, hour) => ({
    hour,
    tokens: hour === 10 ? 600 : 0,
    tokenPeak: hour === 10 ? 600 : 0,
    tokenOff: 0,
    costPeak: hour === 10 ? 3 : 0,
    costOff: 0,
  })),
  meta: {
    enabled: true,
    unPricedModels: [],
    corruptedCount: 0,
    since: new Date(2026, 7, 14, 10).getTime(),
  },
}

interface RenderOpts {
  summary?: (range: Range) => Promise<UsageApiResult>
  model?: CardModel
  prefs?: PrefsStore
}

function render(opts: RenderOpts = {}) {
  const host = document.createElement('div')
  document.body.appendChild(host)
  const store = createOpenStore()
  const root = createRoot(host)
  const backend: ConfigBackend = {
    get: async () => ({
      enabled: true,
      peakWindows: '9-12,14-18',
      prices: [],
      retentionDays: 0,
      refreshSeconds: 15,
    }),
    set: async () => true,
  }
  const summary = opts.summary ?? (async () => ({ ok: true as const, value: empty }))
  const props = {
    t,
    store,
    summaryStore: createSummaryStore({ summary }),
    windows: () =>
      [
        [9, 12],
        [14, 18],
      ] as Array<[number, number]>,
    model: opts.model ?? createCardModel(backend),
    prefs:
      opts.prefs ??
      createPrefsStore({
        get: async () => ({
          enabled: true,
          peakWindows: '9-12,14-18',
          prices: [],
          retentionDays: 0,
          refreshSeconds: 15,
        }),
        set: async () => true,
      }),
  }
  root.render(<Dashboard {...props} />)
  store.set(true)
  return { host, root, store }
}

afterEach(() => {
  document.body.innerHTML = ''
})

describe('Dashboard', () => {
  it('renders nothing while closed', () => {
    const { host, root } = render({})
    expect(host.querySelector('.' + styles.dashboard)).toBeNull()
    root.unmount()
  })
  it('renders the full page when open with summary cards and chart', async () => {
    const { host, root } = render({ summary: async () => ({ ok: true as const, value: sample }) })
    await vi.waitFor(() => {
      expect(host.querySelector('.' + styles.dashboard)).toBeTruthy()
    })
    expect(host.querySelectorAll('.' + styles.statCard).length).toBe(4)
    expect(host.querySelector('svg')).toBeTruthy()
    root.unmount()
  })
  it('switches range and shows the daily chart', async () => {
    const calls: Range[] = []
    const { host, root } = render({
      summary: async (range: Range) => {
        calls.push(range)
        return { ok: true as const, value: empty }
      },
    })
    await vi.waitFor(() => expect(calls).toContain('today'))
    const btn = Array.from(host.querySelectorAll('button')).find(
      (b) => b.textContent === 'usage-stats.range.7d',
    )!
    btn.click()
    await vi.waitFor(() => expect(calls).toContain('7d'))
    root.unmount()
  })
  it('shows the error state with retry', async () => {
    let fail = true
    const { host, root } = render({
      summary: async () =>
        fail
          ? { ok: false as const, error: { code: 'usage-stats-unavailable', message: 'x' } }
          : { ok: true as const, value: empty },
    })
    await vi.waitFor(() => {
      expect(host.textContent).toContain('usage-stats.error.unavailable')
    })
    fail = false
    const retry = host.querySelector('.' + styles.retry) as HTMLButtonElement
    retry.click()
    await vi.waitFor(() => {
      expect(host.querySelector('.' + styles.dashboard)).toBeTruthy()
    })
    root.unmount()
  })
  it('renders the full UI with zero values and a hint when there are no records', async () => {
    const { host, root } = render({})
    await vi.waitFor(() => {
      expect(host.querySelectorAll('.' + styles.statCard).length).toBe(4)
    })
    // 轻量提示保留
    expect(host.textContent).toContain('usage-stats.meta.empty')
    // 图表与表格照常渲染（数值为 0）
    expect(host.querySelector('.' + chartStyles.chart + ' svg')).toBeTruthy()
    expect(host.querySelector('.' + styles.table + ' thead')).toBeTruthy()
    expect(host.querySelectorAll('.' + styles.table + ' tbody tr').length).toBe(0)
    // 统计卡为 0 值
    const tokensCard = Array.from(host.querySelectorAll('.' + styles.statCard)).find(
      (c) => c.querySelector('i')?.textContent === 'usage-stats.tokens',
    )
    expect(tokensCard?.querySelector('b')?.textContent).toBe('0')
    root.unmount()
  })
  it('shows the disabled banner when meta.enabled is false', async () => {
    const { host, root } = render({
      summary: async () => ({
        ok: true as const,
        value: { ...empty, meta: { ...empty.meta, enabled: false } },
      }),
    })
    await vi.waitFor(() => {
      expect(host.textContent).toContain('usage-stats.meta.disabled')
    })
    root.unmount()
  })
  it('shows the writeFailures banner when ledger writes failed', async () => {
    const { host, root } = render({
      summary: async () => ({
        ok: true as const,
        value: { ...sample, meta: { ...sample.meta, writeFailures: 3 } },
      }),
    })
    await vi.waitFor(() => {
      expect(host.textContent).toContain('usage-stats.meta.writeFailures')
    })
    root.unmount()
  })
  it('renders no writeFailures banner when absent (defaults 0)', async () => {
    const { host, root } = render({ summary: async () => ({ ok: true as const, value: sample }) })
    await vi.waitFor(() => {
      expect(host.querySelector('.' + styles.dashboard)).toBeTruthy()
    })
    expect(host.textContent).not.toContain('usage-stats.meta.writeFailures')
    root.unmount()
  })
  it('discards a stale range response when the range switches mid-flight', async () => {
    const resolvers = new Map<Range, (r: UsageApiResult) => void>()
    const summary = vi.fn(
      (range: Range) =>
        new Promise<UsageApiResult>((resolve) => {
          resolvers.set(range, resolve)
        }),
    )
    const { host, root } = render({ summary })
    await vi.waitFor(() => expect(summary).toHaveBeenCalledWith('today'))
    const btn7d = Array.from(host.querySelectorAll('button')).find(
      (b) => b.textContent === 'usage-stats.range.7d',
    )!
    btn7d.click()
    // let the range-change render/effect settle before resolving the old call
    await new Promise((res) => setTimeout(res, 0))
    // old (today) response lands after the switch — must be discarded, not applied
    resolvers.get('today')!({ ok: true, value: sample })
    // discarding guarantees a fresh load for the current range
    await vi.waitFor(() => expect(summary).toHaveBeenCalledWith('7d'))
    expect(host.querySelectorAll('.' + styles.statCard).length).toBe(0)
    resolvers.get('7d')!({ ok: true, value: empty })
    await vi.waitFor(() => {
      expect(host.textContent).toContain('usage-stats.meta.empty')
    })
    // 空数据也渲染完整 UI（数值为 0）
    expect(host.querySelectorAll('.' + styles.statCard).length).toBe(4)
    expect(host.querySelector('.' + chartStyles.chart + ' svg')).toBeTruthy()
    // one initial today call + one fresh 7d call (the bailed effect call never
    // reached summary)
    expect(summary).toHaveBeenCalledTimes(2)
    root.unmount()
  })
  it('keeps the settings panel open across a data refresh', async () => {
    const resolvers: Array<(r: UsageApiResult) => void> = []
    const summary = vi.fn(
      () =>
        new Promise<UsageApiResult>((res) => {
          resolvers.push(res)
        }),
    )
    const { host, root } = render({ summary })
    await vi.waitFor(() => expect(summary).toHaveBeenCalledTimes(1))
    resolvers[0]!({ ok: true, value: sample })
    await vi.waitFor(() => {
      expect(host.querySelector('.' + cardStyles.cardHead)).toBeTruthy()
    })
    // 打开设置面板
    ;(host.querySelector('.' + cardStyles.cardHead) as HTMLButtonElement).click()
    await vi.waitFor(() => {
      expect(host.querySelector('.' + cardStyles.cardOpen)).toBeTruthy()
    })
    // 触发一次数据刷新（手动按钮）
    const refreshBtn = Array.from(host.querySelectorAll('button')).find(
      (b) => b.textContent === 'usage-stats.refresh',
    ) as HTMLButtonElement
    refreshBtn.click()
    await vi.waitFor(() => expect(summary).toHaveBeenCalledTimes(2))
    // 刷新在途：面板仍展开（未卸载）
    expect(host.querySelector('.' + cardStyles.cardOpen)).toBeTruthy()
    // 新数据落地
    resolvers[1]!({ ok: true, value: { ...sample, totals: { ...sample.totals, requests: 2 } } })
    await vi.waitFor(() => {
      const card = Array.from(host.querySelectorAll('.' + styles.statCard)).find(
        (c) => c.querySelector('i')?.textContent === 'usage-stats.requests',
      )
      expect(card?.querySelector('b')?.textContent).toBe('2')
    })
    // 刷新完成后面板依然展开、设置值未被重置
    expect(host.querySelector('.' + cardStyles.cardOpen)).toBeTruthy()
    const enabled = host.querySelector('input[type="checkbox"]') as HTMLInputElement
    expect(enabled.checked).toBe(true)
    root.unmount()
  })
  it('keeps data and shows an error banner when a refresh fails', async () => {
    const resolvers: Array<(r: UsageApiResult) => void> = []
    const summary = vi.fn(
      () =>
        new Promise<UsageApiResult>((res) => {
          resolvers.push(res)
        }),
    )
    const { host, root } = render({ summary })
    await vi.waitFor(() => expect(summary).toHaveBeenCalledTimes(1))
    resolvers[0]!({ ok: true, value: sample })
    await vi.waitFor(() => {
      expect(host.querySelector('.' + styles.statCard)).toBeTruthy()
    })
    const refreshBtn = Array.from(host.querySelectorAll('button')).find(
      (b) => b.textContent === 'usage-stats.refresh',
    ) as HTMLButtonElement
    refreshBtn.click()
    resolvers[1]!({ ok: false, error: { code: 'usage-stats-unavailable', message: 'x' } })
    await vi.waitFor(() => {
      expect(host.textContent).toContain('usage-stats.error.unavailable')
    })
    expect(host.querySelector('.' + styles.statCard)).toBeTruthy() // 旧数据保留
    expect(host.querySelector('.' + styles.retry)).toBeTruthy() // 横幅带重试
    root.unmount()
  })
  it('esc closes the dashboard even when auto-refresh is off', async () => {
    const { host, root, store } = render({
      model: createCardModel({
        get: async () => ({
          enabled: true,
          peakWindows: '9-12,14-18',
          prices: [],
          retentionDays: 0,
          refreshSeconds: 0,
        }),
        set: async () => true,
      }),
    })
    await vi.waitFor(() => {
      expect(host.querySelector('.' + styles.dashboard)).toBeTruthy()
    })
    expect(store.getSnapshot()).toBe(true)
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }))
    expect(store.getSnapshot()).toBe(false)
    root.unmount()
  })
  it('auto-refreshes while open and stops after close', async () => {
    vi.useFakeTimers()
    try {
      let count = 0
      const { root, store } = render({
        model: createCardModel({
          get: async () => ({
            enabled: true,
            peakWindows: '9-12,14-18',
            prices: [],
            retentionDays: 0,
            refreshSeconds: 1,
          }),
          set: async () => true,
        }),
        summary: async () => {
          count += 1
          return { ok: true as const, value: empty }
        },
      })
      await vi.advanceTimersByTimeAsync(50)
      expect(count).toBeGreaterThan(0)
      const before = count
      await vi.advanceTimersByTimeAsync(1100)
      expect(count).toBeGreaterThan(before)
      store.set(false)
      await vi.advanceTimersByTimeAsync(3000)
      const afterClose = count
      await vi.advanceTimersByTimeAsync(3000)
      expect(count).toBe(afterClose)
      root.unmount()
    } finally {
      vi.useRealTimers()
    }
  })
})

describe('Dashboard chart toolbar', () => {
  const big: UsageSummary = {
    totals: {
      requests: 1,
      inputHit: 0,
      inputMiss: 345_000,
      output: 0,
      tokens: 345_000,
      costPeak: 1,
      costOff: 0,
      cost: 1,
      models: 1,
    },
    byModel: [
      {
        model: 'm1',
        requests: 1,
        inputHit: 0,
        inputMiss: 345_000,
        output: 0,
        tokens: 345_000,
        costPeak: 1,
        costOff: 0,
        cost: 1,
      },
    ],
    daily: [
      {
        day: '2026-08-14',
        requests: 1,
        tokens: 345_000,
        tokenPeak: 345_000,
        tokenOff: 0,
        costPeak: 1,
        costOff: 0,
      },
    ],
    hourly: Array.from({ length: 24 }, (_, hour) => ({
      hour,
      tokens: 0,
      tokenPeak: 0,
      tokenOff: 0,
      costPeak: 0,
      costOff: 0,
    })),
    meta: { enabled: true, unPricedModels: [], corruptedCount: 0, since: null },
  }
  it('renders metric and unit segmented toggles above the chart', async () => {
    const { host, root } = render({ summary: async () => ({ ok: true as const, value: sample }) })
    await vi.waitFor(() => {
      expect(host.querySelector('.' + styles.toolbar)).toBeTruthy()
    })
    const labels = Array.from(host.querySelectorAll('.' + styles.toolbar + ' button')).map(
      (b) => b.textContent,
    )
    expect(labels).toContain('usage-stats.metric.cost')
    expect(labels).toContain('usage-stats.metric.tokens')
    expect(labels).toContain('usage-stats.unit.km')
    expect(labels).toContain('usage-stats.unit.cn')
    root.unmount()
  })
  it('switches the whole page token display to Chinese units (万)', async () => {
    const { host, root } = render({ summary: async () => ({ ok: true as const, value: big }) })
    await vi.waitFor(() => {
      expect(host.querySelector('.' + styles.toolbar)).toBeTruthy()
    })
    // 默认 K/M：345,000 → 345K
    const cardOf = () =>
      Array.from(host.querySelectorAll('.' + styles.statCard)).find(
        (c) => c.querySelector('i')?.textContent === 'usage-stats.tokens',
      )
    expect(cardOf()?.querySelector('b')?.textContent).toBe('345K')
    // 切到 万/亿
    const cnBtn = Array.from(host.querySelectorAll('.' + styles.toolbar + ' button')).find(
      (b) => b.textContent === 'usage-stats.unit.cn',
    ) as HTMLButtonElement
    cnBtn.click()
    await vi.waitFor(() => {
      expect(cardOf()?.querySelector('b')?.textContent).toBe('34.5万')
    })
    root.unmount()
  })
  it('switches the chart metric to tokens without breaking the page', async () => {
    const { host, root } = render({ summary: async () => ({ ok: true as const, value: big }) })
    await vi.waitFor(() => {
      expect(host.querySelector('.' + styles.toolbar)).toBeTruthy()
    })
    const tkBtn = Array.from(host.querySelectorAll('.' + styles.toolbar + ' button')).find(
      (b) => b.textContent === 'usage-stats.metric.tokens',
    ) as HTMLButtonElement
    tkBtn.click()
    await vi.waitFor(() => {
      // token 模式下 Y 轴无 ¥ 前缀
      const svg = host.querySelector('.' + chartStyles.chart + ' svg')!
      const ticks = Array.from(svg.querySelectorAll('text.recharts-cartesian-axis-tick-value')).map(
        (el) => el.textContent ?? '',
      )
      expect(ticks.some((v) => v.startsWith('¥'))).toBe(false)
    })
    root.unmount()
  })
  it('renders the chart type toggle and switches to line', async () => {
    const { host, root } = render({ summary: async () => ({ ok: true as const, value: sample }) })
    await vi.waitFor(() => {
      expect(host.querySelector('.' + styles.toolbar)).toBeTruthy()
    })
    const labels = Array.from(host.querySelectorAll('.' + styles.toolbar + ' button')).map(
      (b) => b.textContent,
    )
    expect(labels).toContain('usage-stats.chart.bar')
    expect(labels).toContain('usage-stats.chart.line')
    const lineBtn = Array.from(host.querySelectorAll('.' + styles.toolbar + ' button')).find(
      (b) => b.textContent === 'usage-stats.chart.line',
    ) as HTMLButtonElement
    lineBtn.click()
    await vi.waitFor(() => {
      expect(
        host.querySelectorAll('.' + chartStyles.chart + ' svg .recharts-line-curve').length,
      ).toBe(2)
    })
    root.unmount()
  })
  it('switches back to bar and keeps metric/unit toggles working', async () => {
    const { host, root } = render({ summary: async () => ({ ok: true as const, value: big }) })
    await vi.waitFor(() => {
      expect(host.querySelector('.' + styles.toolbar)).toBeTruthy()
    })
    const lineBtn = Array.from(host.querySelectorAll('.' + styles.toolbar + ' button')).find(
      (b) => b.textContent === 'usage-stats.chart.line',
    ) as HTMLButtonElement
    lineBtn.click()
    await vi.waitFor(() => {
      expect(
        host.querySelectorAll('.' + chartStyles.chart + ' svg .recharts-line-curve').length,
      ).toBe(2)
    })
    const barBtn = Array.from(host.querySelectorAll('.' + styles.toolbar + ' button')).find(
      (b) => b.textContent === 'usage-stats.chart.bar',
    ) as HTMLButtonElement
    barBtn.click()
    await vi.waitFor(() => {
      expect(
        host.querySelectorAll('.' + chartStyles.chart + ' svg .recharts-line-curve').length,
      ).toBe(0)
    })
    // metric 切换在折线/柱状下都生效（token 模式 Y 轴无 ¥）
    const tkBtn = Array.from(host.querySelectorAll('.' + styles.toolbar + ' button')).find(
      (b) => b.textContent === 'usage-stats.metric.tokens',
    ) as HTMLButtonElement
    tkBtn.click()
    await vi.waitFor(() => {
      const svg = host.querySelector('.' + chartStyles.chart + ' svg')!
      const ticks = Array.from(svg.querySelectorAll('text.recharts-cartesian-axis-tick-value')).map(
        (el) => el.textContent ?? '',
      )
      expect(ticks.some((v) => v.startsWith('¥'))).toBe(false)
    })
    root.unmount()
  })

  it('restores persisted prefs (metric/unit/chart) from the store', async () => {
    const prefs = createPrefsStore({
      get: async () => ({ ui: { metric: 'tokens', unit: 'cn', chart: 'line' } }),
      set: async () => true,
    })
    const { host, root } = render({
      prefs,
      summary: async () => ({ ok: true as const, value: sample }),
    })
    await vi.waitFor(() => {
      const active = Array.from(
        host.querySelectorAll('.' + styles.toolbar + ' button.' + styles.segActive),
      ).map((b) => b.textContent)
      expect(active).toContain('usage-stats.metric.tokens')
      expect(active).toContain('usage-stats.unit.cn')
      expect(active).toContain('usage-stats.chart.line')
    })
    await vi.waitFor(() => {
      expect(
        host.querySelectorAll('.' + chartStyles.chart + ' svg .recharts-line-curve').length,
      ).toBe(2)
    })
    root.unmount()
  })

  it('persists a toggle change back through the store', async () => {
    const set = vi.fn(async () => true)
    const prefs = createPrefsStore({
      get: async () => ({
        enabled: true,
        peakWindows: '9-12,14-18',
        prices: [],
        retentionDays: 0,
        refreshSeconds: 15,
      }),
      set,
    })
    const { host, root } = render({
      prefs,
      summary: async () => ({ ok: true as const, value: big }),
    })
    await vi.waitFor(() => expect(host.querySelector('.' + styles.toolbar)).toBeTruthy())
    const cnBtn = Array.from(host.querySelectorAll('.' + styles.toolbar + ' button')).find(
      (b) => b.textContent === 'usage-stats.unit.cn',
    ) as HTMLButtonElement
    cnBtn.click()
    await vi.waitFor(() => expect(set).toHaveBeenCalled())
    expect(set).toHaveBeenCalledWith({ metric: 'cost', unit: 'cn', chart: 'bar' })
    expect(prefs.getSnapshot().unit).toBe('cn')
    root.unmount()
  })

  it('shows a save-failed banner and retries persistence', async () => {
    let ok = false
    const set = vi.fn(async () => ok)
    const prefs = createPrefsStore({
      get: async () => ({
        enabled: true,
        peakWindows: '9-12,14-18',
        prices: [],
        retentionDays: 0,
        refreshSeconds: 15,
      }),
      set,
    })
    const { host, root } = render({
      prefs,
      summary: async () => ({ ok: true as const, value: sample }),
    })
    await vi.waitFor(() => expect(host.querySelector('.' + styles.toolbar)).toBeTruthy())
    const lineBtn = Array.from(host.querySelectorAll('.' + styles.toolbar + ' button')).find(
      (b) => b.textContent === 'usage-stats.chart.line',
    ) as HTMLButtonElement
    lineBtn.click()
    await vi.waitFor(() => expect(host.textContent).toContain('usage-stats.prefs.saveFailed'))
    ok = true
    const retry = host.querySelector('.' + styles.retry) as HTMLButtonElement
    retry.click()
    await vi.waitFor(() => expect(host.textContent).not.toContain('usage-stats.prefs.saveFailed'))
    root.unmount()
  })
})
