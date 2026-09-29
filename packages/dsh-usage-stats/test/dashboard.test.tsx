// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest'
import { createRoot } from 'react-dom/client'
import { Dashboard } from '../src/client/dashboard'
import { createOpenStore } from '../src/client/open-store'
import { createCardModel, type CardModel, type ConfigBackend } from '../src/client/card-model'
import { createSummaryStore } from '../src/client/summary-store'
import { createPrefsStore, type PrefsStore } from '../src/client/prefs-store'
import type { Range, UsageApiResult, UsageSummary } from '../src/client/usage-api'
import type { Catalog } from '../src/client/catalog-api'
import styles from '../src/client/dashboard.module.css'
import chartStyles from '../src/client/charts.module.css'

const t = (k: string) => k

// P2 起客户端直接用宿主 query.ts 的 QueryResult（类型同源，契约变更不再静默通过编译）
const emptyBucket = () => ({
  requests: 0,
  input: 0,
  cacheRead: 0,
  cacheWrite: 0,
  output: 0,
  reasoning: 0,
  tokens: 0,
  cost: 0,
  costPeak: 0,
  tokenPeak: 0,
  costOff: 0,
  tokenOff: 0,
})

const emptyHourly = (): UsageSummary['hourly'] =>
  Array.from({ length: 24 }, (_, hour) => ({
    hour,
    tokens: 0,
    cost: 0,
    tokenPeak: 0,
    tokenOff: 0,
    costPeak: 0,
    costOff: 0,
  }))

const empty: UsageSummary = {
  totals: { ...emptyBucket(), sessions: 0 },
  byProject: [],
  byDepth: { main: emptyBucket(), subagent: emptyBucket() },
  byModel: [],
  daily: [],
  hourly: emptyHourly(),
  sessions: [],
  meta: { enabled: true, unPricedModels: [], failedSessions: 0, degraded: false, since: null },
}

// Non-empty fixture for the full-page render test (empty data renders the
// empty state instead of the cards, per the design).
const sample: UsageSummary = {
  totals: {
    ...emptyBucket(),
    requests: 1,
    input: 200,
    cacheRead: 100,
    output: 300,
    tokens: 600,
    costPeak: 3,
    costOff: 1.5,
    cost: 4.5,
    sessions: 1,
  },
  byProject: [
    {
      cwd: '/p',
      ...emptyBucket(),
      requests: 1,
      input: 200,
      cacheRead: 100,
      output: 300,
      tokens: 600,
      costPeak: 3,
      costOff: 1.5,
      cost: 4.5,
    },
  ],
  byDepth: { main: { ...emptyBucket(), requests: 1 }, subagent: emptyBucket() },
  byModel: [
    {
      provider: 'deepseek-official',
      model: 'deepseek-v4-flash',
      ...emptyBucket(),
      requests: 1,
      input: 200,
      cacheRead: 100,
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
      ...emptyBucket(),
      requests: 1,
      tokens: 600,
      tokenPeak: 600,
      costPeak: 3,
      costOff: 1.5,
    },
  ],
  hourly: emptyHourly().map((h) =>
    h.hour === 10 ? { ...h, tokens: 600, tokenPeak: 600, costPeak: 3, cost: 3 } : h,
  ),
  sessions: [],
  meta: {
    enabled: true,
    unPricedModels: [],
    failedSessions: 0,
    degraded: false,
    since: new Date(2026, 7, 14, 10).getTime(),
  },
}

interface RenderOpts {
  summary?: (range: Range) => Promise<UsageApiResult>
  /** 热力图 store 的独立数据源（固定请求 all，窗口 26 周），默认与 summary 相同的空数据 */
  heatmapSummary?: (range: Range) => Promise<UsageApiResult>
  model?: CardModel
  prefs?: PrefsStore
  /** 供应商/模型目录（显示名）；默认 null = catalog 不可用，UI 退化为只显示 provider id */
  catalog?: () => Promise<Catalog | null>
}

function render(opts: RenderOpts = {}) {
  const host = document.createElement('div')
  document.body.appendChild(host)
  const store = createOpenStore()
  const root = createRoot(host)
  const backend: ConfigBackend = {
    get: async () => ({
      enabled: true,
      prices: [],
      retentionDays: 0,
      refreshSeconds: 15,
    }),
    set: async () => true,
  }
  const summary = opts.summary ?? (async () => ({ ok: true as const, value: empty }))
  const heatmapSummary = opts.heatmapSummary ?? (async () => ({ ok: true as const, value: empty }))
  const props = {
    t,
    store,
    summaryStore: createSummaryStore({ summary }),
    heatmap: createSummaryStore({ summary: heatmapSummary, range: 'all' }),
    catalog: opts.catalog ?? (async () => null),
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
  it('明细表显示供应商显示名、兜底标记与供应商数', async () => {
    const twoProviders: UsageSummary = {
      ...sample,
      totals: { ...sample.totals },
      byModel: [
        {
          ...emptyBucket(),
          provider: 'uino',
          model: 'gpt-5.6-terra',
          requests: 2,
          cacheRead: 100,
          input: 200,
          output: 300,
          tokens: 600,
          costPeak: 3,
          costOff: 1.5,
          cost: 4.5,
          // 首达顺序（非字典序）：UI 必须原样消费
          fallback: ['uino/*', '*'],
        },
        {
          ...emptyBucket(),
          provider: 'deepseek-official',
          model: 'deepseek-v4-flash',
          requests: 1,
          cacheRead: 10,
          input: 20,
          output: 30,
          tokens: 60,
          costPeak: 0.3,
          costOff: 0.2,
          cost: 0.5,
        },
      ],
    }
    const { host, root } = render({
      summary: async () => ({ ok: true as const, value: twoProviders }),
      catalog: async () => ({
        providers: [
          { id: 'uino', name: 'UINO', models: [{ id: 'gpt-5.6-terra', name: 'GPT 5.6 Terra' }] },
          { id: 'deepseek-official', models: [] },
        ],
      }),
    })
    await vi.waitFor(() => {
      expect(host.querySelector('.' + styles.providerBadge)?.textContent).toBe('UINO')
    })
    // 供应商列：每行一个徽标；catalog 无显示名的供应商回退 provider id
    expect(
      Array.from(host.querySelectorAll('.' + styles.providerBadge)).map((b) => b.textContent),
    ).toEqual(['UINO', 'deepseek-official'])
    // 模型列：显示模型 id，catalog 中的显示名进 title
    const modelCells = Array.from(
      host.querySelectorAll('.' + styles.table + ' tbody tr td:nth-child(2)'),
    )
    expect(modelCells.map((c) => c.textContent)).toEqual(['gpt-5.6-terra!', 'deepseek-v4-flash'])
    expect((modelCells[0] as HTMLElement).title).toBe('GPT 5.6 Terra')
    // 兜底标记 tooltip：原样消费 fallback（首达顺序，不再排序/去重）
    const mark = host.querySelector('.' + styles.fallbackMark) as HTMLElement
    expect(mark.textContent).toBe('!')
    expect(mark.getAttribute('role')).toBe('img')
    expect(mark.getAttribute('aria-label')).toBe(
      'usage-stats.table.fallbackTip'.replace('{rules}', 'uino/*, *'),
    )
    expect(mark.title).toBe('usage-stats.table.fallbackTip'.replace('{rules}', 'uino/*, *'))
    // 统计卡「模型数」副标显示供应商数
    const modelsCard = Array.from(host.querySelectorAll('.' + styles.statCard)).find(
      (c) => c.querySelector('i')?.textContent === 'usage-stats.models',
    )
    expect(modelsCard?.querySelector('b')?.textContent).toBe('2')
    expect(modelsCard?.querySelector('em')?.textContent).toBe('usage-stats.providers 2')
    root.unmount()
  })
  it('catalog 不可用时供应商列回退到 provider id（卡片不空白）', async () => {
    const degraded: UsageSummary = {
      ...sample,
      totals: { ...sample.totals },
      byModel: [
        { ...sample.byModel[0], provider: 'uino' },
        { ...sample.byModel[0], provider: '', model: 'legacy-model' },
      ],
    }
    const { host, root } = render({ summary: async () => ({ ok: true as const, value: degraded }) })
    await vi.waitFor(() => {
      expect(host.querySelector('.' + styles.providerBadge)?.textContent).toBe('uino')
    })
    // 空 provider 走「未知」文案；目录缺失时列表照常渲染
    expect(
      Array.from(host.querySelectorAll('.' + styles.providerBadge)).map((b) => b.textContent),
    ).toEqual(['uino', 'usage-stats.provider.unknown'])
    expect(host.querySelectorAll('.' + styles.table + ' tbody tr').length).toBe(2)
    // 无兜底命中时不出现标记
    expect(host.querySelector('.' + styles.fallbackMark)).toBeNull()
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
  it('shows the degraded banner when the index could not be persisted', async () => {
    const { host, root } = render({
      summary: async () => ({
        ok: true as const,
        value: { ...sample, meta: { ...sample.meta, degraded: true } },
      }),
    })
    await vi.waitFor(() => {
      expect(host.textContent).toContain('usage-stats.meta.degraded')
    })
    root.unmount()
  })
  it('renders no degraded banner when the index is healthy', async () => {
    const { host, root } = render({ summary: async () => ({ ok: true as const, value: sample }) })
    await vi.waitFor(() => {
      expect(host.querySelector('.' + styles.dashboard)).toBeTruthy()
    })
    expect(host.textContent).not.toContain('usage-stats.meta.degraded')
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
  it('renders the 26-week heatmap and requests the all-time range', async () => {
    const calls: Range[] = []
    const { host, root } = render({
      heatmapSummary: async (range: Range) => {
        calls.push(range)
        return { ok: true as const, value: sample }
      },
    })
    await vi.waitFor(() => expect(calls).toContain('all'))
    await vi.waitFor(() => {
      expect(host.querySelector('.' + styles.heatmap)).toBeTruthy()
    })
    // 26 周窗口 + 周对齐填充：189 格（27 列 × 7 行）
    expect(host.querySelectorAll('.' + styles.cell).length).toBe(189)
    // 热力图位于每日图表之后、模型表格之前
    const chart = host.querySelector('.' + chartStyles.chart)
    const heatmap = host.querySelector('.' + styles.heatmap)
    const table = host.querySelector('.' + styles.table)
    expect(chart && heatmap && table).toBeTruthy()
    expect(chart!.compareDocumentPosition(heatmap!) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
    expect(heatmap!.compareDocumentPosition(table!) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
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
      ...emptyBucket(),
      requests: 1,
      cacheRead: 0,
      input: 345_000,
      output: 0,
      tokens: 345_000,
      costPeak: 1,
      costOff: 0,
      cost: 1,
      sessions: 1,
    },
    byProject: [],
    byDepth: { main: emptyBucket(), subagent: emptyBucket() },
    sessions: [],
    byModel: [
      {
        ...emptyBucket(),
        provider: 'deepseek-official',
        model: 'm1',
        requests: 1,
        cacheRead: 0,
        input: 345_000,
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
        ...emptyBucket(),
        requests: 1,
        tokens: 345_000,
        tokenPeak: 345_000,
        tokenOff: 0,
        costPeak: 1,
        costOff: 0,
      },
    ],
    hourly: emptyHourly(),
    meta: { enabled: true, unPricedModels: [], failedSessions: 0, degraded: false, since: null },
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
      get: async () => ({
        ui: { metric: 'tokens', unit: 'cn', chart: 'line', priceView: 'lines' },
      }),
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
    expect(set).toHaveBeenCalledWith({
      metric: 'cost',
      unit: 'cn',
      chart: 'bar',
      priceView: 'lines',
    })
    expect(prefs.getSnapshot().unit).toBe('cn')
    root.unmount()
  })

  it('shows a save-failed banner and retries persistence', async () => {
    let ok = false
    const set = vi.fn(async () => ok)
    const prefs = createPrefsStore({
      get: async () => ({
        enabled: true,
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
