// @vitest-environment jsdom
import { describe, expect, it, vi } from 'vitest'
import { createRoot } from 'react-dom/client'
import { createOpenStore } from '../src/client/open-store'
import { UsageTrigger } from '../src/client/trigger'
import type { UsageApiResult } from '../src/client/usage-api'
import styles from '../src/client/trigger.module.css'

const t = (key: string, params?: Record<string, unknown>): string =>
  params ? key + ' ' + JSON.stringify(params) : key

function okSummary(cost: number, enabled = true): () => Promise<UsageApiResult> {
  const bucket = () => ({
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
  return async () => ({
    ok: true,
    value: {
      totals: { ...bucket(), requests: 1, costPeak: cost, cost, sessions: 1 },
      byProject: [],
      byDepth: { main: bucket(), subagent: bucket() },
      byModel: [],
      daily: [],
      hourly: [],
      sessions: [],
      meta: { enabled, unPricedModels: [], failedSessions: 0, degraded: false, since: null },
    },
  })
}

/** 只关心 tokens 读数的桩（cost 固定，避免"误显示金额"也能蒙混过关）。 */
function okTokensSummary(tokens: number, cost: number): () => Promise<UsageApiResult> {
  const base = okSummary(cost)
  return async () => {
    const r = await base()
    if (r.ok) return { ok: true, value: { ...r.value, totals: { ...r.value.totals, tokens } } }
    return r
  }
}

function errSummary(): () => Promise<UsageApiResult> {
  return async () => ({ ok: false, error: { code: 'internal', message: 'boom' } })
}

const render = async (props: Record<string, unknown>) => {
  const host = document.createElement('div')
  document.body.appendChild(host)
  const store = createOpenStore()
  const root = createRoot(host)
  root.render(
    <UsageTrigger
      t={t}
      store={store}
      wide
      summary={okSummary(0)}
      sidebarMetric={() => 'cost'}
      tokenUnit={() => 'km'}
      refreshSeconds={() => 0}
      {...props}
    />,
  )
  return { host, root, store }
}

describe('UsageTrigger', () => {
  it('renders a full-row button with label and toggles the store on click', async () => {
    const { host, root, store } = await render({})
    await vi.waitFor(() => expect(host.querySelector('.' + styles.triggerRow)).toBeTruthy())
    const row = host.querySelector('.' + styles.triggerRow) as HTMLButtonElement
    expect(row.textContent).toContain('usage-stats.open')
    expect(row.getAttribute('aria-label')).toBe('usage-stats.open')
    // 整行是一个可点按钮（无嵌套 button），内部是 div 结构
    expect(host.querySelectorAll('.' + styles.triggerRow + ' button').length).toBe(0)
    // SVG 图标（非 emoji，跨平台渲染一致）
    expect(host.querySelector('svg.' + styles.triggerIcon)).toBeTruthy()
    expect(row.textContent).not.toContain('📊')
    expect(host.querySelector('.' + styles.triggerRow + ' .' + styles.trigger)).toBeTruthy()
    expect(store.getSnapshot()).toBe(false)
    row.click()
    expect(store.getSnapshot()).toBe(true)
    row.click()
    expect(store.getSnapshot()).toBe(false)
    root.unmount()
    host.remove()
  })
  it('shows compact today cost with full tooltip; clicking it opens the dashboard', async () => {
    const { host, root, store } = await render({ summary: okSummary(12345.67) })
    await vi.waitFor(() => expect(host.querySelector('.' + styles.sidebarCost)).toBeTruthy())
    const cost = host.querySelector('.' + styles.sidebarCost) as HTMLDivElement
    expect(cost.textContent).toContain('¥1.2万')
    expect(cost.title).toBe(t('usage-stats.sidebar.costTooltip', { value: '12345.67' }))
    // 金额区无独立点击（整行按钮统一处理），点击冒泡到行按钮
    cost.click()
    expect(store.getSnapshot()).toBe(true)
    root.unmount()
    host.remove()
  })
  it('renders a clickable rail button without the row or the amount', async () => {
    const { host, root, store } = await render({ wide: false })
    await vi.waitFor(() => expect(host.querySelector('button.' + styles.triggerRail)).toBeTruthy())
    const rail = host.querySelector('button.' + styles.triggerRail) as HTMLButtonElement
    expect(rail.getAttribute('aria-label')).toBe('usage-stats.open')
    expect(host.querySelector('.' + styles.sidebarCost)).toBeNull()
    expect(host.querySelector('.' + styles.triggerRow)).toBeNull()
    // 窄轨点击同样打开仪表盘（回归保护）
    expect(store.getSnapshot()).toBe(false)
    rail.click()
    expect(store.getSnapshot()).toBe(true)
    root.unmount()
    host.remove()
  })
  it('hides the amount when sidebarMetric is off', async () => {
    const { host, root } = await render({ sidebarMetric: () => 'off' })
    await vi.waitFor(() => expect(host.querySelector('.' + styles.trigger)).toBeTruthy())
    await new Promise((resolve) => setTimeout(resolve, 0))
    expect(host.querySelector('.' + styles.sidebarCost)).toBeNull()
    root.unmount()
    host.remove()
  })
  it('shows dash on error and hides when stats are disabled', async () => {
    const { host, root } = await render({ summary: errSummary() })
    await vi.waitFor(() => expect(host.querySelector('.' + styles.sidebarCostMuted)).toBeTruthy())
    expect(host.querySelector('.' + styles.sidebarCostMuted)!.textContent).toBe('—')
    root.unmount()
    host.remove()
    const host2 = document.createElement('div')
    document.body.appendChild(host2)
    const root2 = createRoot(host2)
    root2.render(
      <UsageTrigger
        t={t}
        store={createOpenStore()}
        wide
        summary={okSummary(5, false)}
        sidebarMetric={() => 'cost'}
        tokenUnit={() => 'km'}
        refreshSeconds={() => 0}
      />,
    )
    await new Promise((resolve) => setTimeout(resolve, 0))
    await new Promise((resolve) => setTimeout(resolve, 0))
    expect(host2.querySelector('.' + styles.sidebarCost)).toBeNull()
    root2.unmount()
    host2.remove()
  })
  it('shows today tokens instead of money when sidebarMetric is tokens（P2 trigger 决策 A）', async () => {
    const { host, root } = await render({
      summary: okTokensSummary(12_300_000, 999),
      sidebarMetric: () => 'tokens',
      tokenUnit: () => 'km',
    })
    await vi.waitFor(() => expect(host.querySelector('.' + styles.sidebarCost)).toBeTruthy())
    const el = host.querySelector('.' + styles.sidebarCost) as HTMLDivElement
    expect(el.textContent).toContain('12.3M')
    expect(el.textContent).not.toContain('¥')
    expect(el.title).toBe(t('usage-stats.sidebar.tokensTooltip', { value: '12300000' }))
    root.unmount()
    host.remove()
  })

  it('tokens 口径跟随 unit=cn 显示万/亿', async () => {
    const { host, root } = await render({
      summary: okTokensSummary(12_300_000, 999),
      sidebarMetric: () => 'tokens',
      tokenUnit: () => 'cn',
    })
    await vi.waitFor(() => expect(host.querySelector('.' + styles.sidebarCost)).toBeTruthy())
    expect(host.querySelector('.' + styles.sidebarCost)!.textContent).toContain('1230万')
    root.unmount()
    host.remove()
  })

  it('shows dash while loading without a tooltip title', async () => {
    const { host, root } = await render({
      summary: () => new Promise<UsageApiResult>(() => {}),
    })
    await vi.waitFor(() => expect(host.querySelector('.' + styles.sidebarCostMuted)).toBeTruthy())
    const dash = host.querySelector('.' + styles.sidebarCostMuted)!
    expect(dash.textContent).toBe('—')
    expect(dash.hasAttribute('title')).toBe(false)
    root.unmount()
    host.remove()
  })
})
