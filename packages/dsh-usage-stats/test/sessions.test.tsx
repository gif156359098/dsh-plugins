// @vitest-environment jsdom
import { describe, expect, it, vi } from 'vitest'
import { createRoot } from 'react-dom/client'
import { Sessions } from '../src/client/tabs/sessions'
import type { UsageSummary } from '../src/client/usage-api'
import type { SessionDetail } from '../src/client/session-detail-api'

const t = (k: string) => k
const settle = () => new Promise((resolve) => setTimeout(resolve, 0))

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

function session(id: string, over: Record<string, unknown> = {}) {
  return {
    id,
    ...bucket(),
    meta: { createdAt: 1_700_000_000_000, depth: 0, isSubagent: false },
    ...over,
  }
}

function data(sessions: unknown[]): UsageSummary {
  return {
    totals: { ...bucket(), sessions: sessions.length },
    byProject: [],
    byDepth: { main: bucket(), subagent: bucket() },
    byModel: [],
    daily: [],
    hourly: [],
    sessions,
    meta: { enabled: true, unPricedModels: [], failedSessions: 0, degraded: false, since: null },
  } as unknown as UsageSummary
}

async function mount(node: JSX.Element) {
  const host = document.createElement('div')
  document.body.appendChild(host)
  const root = createRoot(host)
  root.render(node)
  await settle()
  return { host, root }
}

const okDetail = (id: string): Promise<SessionDetail> =>
  Promise.resolve({
    id,
    meta: {},
    total: 2,
    rows: [
      { time: new Date(2026, 8, 29, 10).getTime(), provider: 'p', model: 'm', tokens: 100 },
      { time: new Date(2026, 8, 29, 11).getTime(), provider: 'p', model: 'm', tokens: 50 },
    ],
  })

describe('Sessions（P4 Task 1）', () => {
  it('空数据显示显式空态', async () => {
    const { host, root } = await mount(<Sessions data={data([])} unit="km" t={t} />)
    expect(host.querySelector('[data-sessions-empty]')).toBeTruthy()
    expect(host.querySelector('[data-usage-sessions]')).toBeNull()
    root.unmount()
    host.remove()
  })

  it('默认按时间降序（新的在前）', async () => {
    const rows = [
      session('old', { meta: { createdAt: 100, depth: 0, isSubagent: false } }),
      session('new', { meta: { createdAt: 900, depth: 0, isSubagent: false } }),
    ]
    const { host, root } = await mount(<Sessions data={data(rows)} unit="km" t={t} />)
    const ids = Array.from(host.querySelectorAll('[data-session-row]')).map((e) =>
      e.getAttribute('data-session-row'),
    )
    expect(ids).toEqual(['new', 'old'])
    root.unmount()
    host.remove()
  })

  it('点 token 列表头改为按 token 降序，再点一次升序', async () => {
    const rows = [session('a', { tokens: 10 }), session('b', { tokens: 99 })]
    const { host, root } = await mount(<Sessions data={data(rows)} unit="km" t={t} />)
    const head = host.querySelector('[data-session-sort="tokens"]') as HTMLButtonElement
    head.click()
    await settle()
    expect(
      Array.from(host.querySelectorAll('[data-session-row]')).map((e) =>
        e.getAttribute('data-session-row'),
      ),
    ).toEqual(['b', 'a'])
    head.click()
    await settle()
    expect(
      Array.from(host.querySelectorAll('[data-session-row]')).map((e) =>
        e.getAttribute('data-session-row'),
      ),
    ).toEqual(['a', 'b'])
    root.unmount()
    host.remove()
  })

  it('分页：25 条只渲染 20 行，翻页后剩 5 行', async () => {
    const rows = Array.from({ length: 25 }, (_, i) =>
      session('s' + String(i).padStart(2, '0'), {
        meta: { createdAt: 1000 + i, depth: 0, isSubagent: false },
      }),
    )
    const { host, root } = await mount(<Sessions data={data(rows)} unit="km" t={t} />)
    expect(host.querySelectorAll('[data-session-row]').length).toBe(20)
    expect(host.querySelector('[data-session-page-info]')!.textContent).toBe('1 / 2')
    ;(host.querySelector('[data-session-page="next"]') as HTMLButtonElement).click()
    await settle()
    expect(host.querySelectorAll('[data-session-row]').length).toBe(5)
    root.unmount()
    host.remove()
  })

  it('展开行会拉详情并渲染小时趋势 + 明细行数', async () => {
    const detail = vi.fn(okDetail)
    const { host, root } = await mount(
      <Sessions data={data([session('x')])} unit="km" t={t} detail={detail} />,
    )
    ;(host.querySelector('[data-session-expand="x"]') as HTMLButtonElement).click()
    await settle()
    await settle()
    expect(detail).toHaveBeenCalledWith('x')
    expect(host.querySelector('[data-session-detail="x"]')).toBeTruthy()
    expect(host.textContent).toContain('usage-stats.sessions.rowCount 2 / 2')
    // 小时趋势：10 点与 11 点各一根非空柱
    const nonEmpty = Array.from(host.querySelectorAll('[data-trend-seg]'))
    expect(nonEmpty.length).toBe(2)
    root.unmount()
    host.remove()
  })

  it('详情拉取失败时给出提示而不是空白', async () => {
    const { host, root } = await mount(
      <Sessions data={data([session('x')])} unit="km" t={t} detail={() => Promise.resolve(null)} />,
    )
    ;(host.querySelector('[data-session-expand="x"]') as HTMLButtonElement).click()
    await settle()
    await settle()
    expect(host.textContent).toContain('usage-stats.sessions.detailFailed')
    root.unmount()
    host.remove()
  })

  it('父会话不在数据里时不是可点按钮（点了没反应比没有更糟）', async () => {
    const rows = [
      session('child', {
        meta: { createdAt: 5, depth: 1, isSubagent: true, parentSession: 'gone' },
      }),
    ]
    const { host, root } = await mount(
      <Sessions data={data(rows)} unit="km" t={t} detail={okDetail} />,
    )
    ;(host.querySelector('[data-session-expand="child"]') as HTMLButtonElement).click()
    await settle()
    await settle()
    expect(host.querySelector('[data-session-parent]')).toBeNull()
    expect(host.textContent).toContain('usage-stats.sessions.parentMissing')
    root.unmount()
    host.remove()
  })

  it('父会话在数据里时渲染为可点链接', async () => {
    const rows = [
      session('parent', { meta: { createdAt: 9, depth: 0, isSubagent: false } }),
      session('child', {
        meta: { createdAt: 5, depth: 1, isSubagent: true, parentSession: 'parent' },
      }),
    ]
    const { host, root } = await mount(
      <Sessions data={data(rows)} unit="km" t={t} detail={okDetail} />,
    )
    ;(host.querySelector('[data-session-expand="child"]') as HTMLButtonElement).click()
    await settle()
    await settle()
    expect(host.querySelector('[data-session-parent="parent"]')).toBeTruthy()
    root.unmount()
    host.remove()
  })
})
