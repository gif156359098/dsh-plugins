// @vitest-environment jsdom
import { describe, expect, it } from 'vitest'
import { createRoot } from 'react-dom/client'
import { Projects } from '../src/client/tabs/projects'
import { Detail } from '../src/client/tabs/detail'
import type { UsageSummary } from '../src/client/usage-api'
import projectStyles from '../src/client/tabs/projects.module.css'

const t = (k: string) => k
const settle = () => new Promise((resolve) => setTimeout(resolve, 0))

const bucket = (over: Record<string, unknown> = {}) => ({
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
  ...over,
})

const base = (over: Partial<UsageSummary>): UsageSummary =>
  ({
    totals: { ...bucket(), sessions: 0 },
    byProject: [],
    byDepth: { main: bucket(), subagent: bucket() },
    byModel: [],
    daily: [],
    hourly: [],
    sessions: [],
    meta: { enabled: true, unPricedModels: [], failedSessions: 0, degraded: false, since: null },
    ...over,
  }) as unknown as UsageSummary

async function mount(node: JSX.Element) {
  const host = document.createElement('div')
  document.body.appendChild(host)
  const root = createRoot(host)
  root.render(node)
  await settle()
  return { host, root }
}

describe('Projects（P4 Task 2）', () => {
  it('空数据显式空态', async () => {
    const { host, root } = await mount(<Projects data={base({})} unit="km" t={t} />)
    expect(host.querySelector('[data-projects-empty]')).toBeTruthy()
    root.unmount()
    host.remove()
  })

  it('项目名只取路径末段，完整路径落在 title（Windows 反斜杠也要正确）', async () => {
    const data = base({
      byProject: [
        { cwd: 'E:\\work\\demo-web', ...bucket({ tokens: 100 }) },
        { cwd: '/home/u/dsh-plugins', ...bucket({ tokens: 50 }) },
      ],
    })
    const { host, root } = await mount(<Projects data={data} unit="km" t={t} />)
    const names = Array.from(
      host.querySelectorAll('[data-project-card] .' + projectStyles.name),
    ).map((e) => e.textContent)
    expect(names).toEqual(['demo-web', 'dsh-plugins'])
    // 按位置取卡片：CSS 属性选择器里反斜杠是转义字符，拿 Windows 路径当属性值定位会失配
    const first = host
      .querySelectorAll('[data-project-card]')[0]
      .querySelector('.' + projectStyles.name)
    expect(first?.getAttribute('title')).toBe('E:\\work\\demo-web')
    root.unmount()
    host.remove()
  })

  it('无 cwd 走 (无工作区) 兜底，不显示空字符串', async () => {
    const data = base({ byProject: [{ cwd: '(no cwd)', ...bucket({ tokens: 1 }) }] })
    const { host, root } = await mount(<Projects data={data} unit="km" t={t} />)
    expect(host.textContent).toContain('usage-stats.dim.noCwd')
    root.unmount()
    host.remove()
  })

  it('点开卡片列出该项目的会话', async () => {
    const data = base({
      byProject: [{ cwd: '/p', ...bucket({ tokens: 10 }) }],
      sessions: [
        {
          id: 'sess-1234',
          ...bucket({ tokens: 10 }),
          meta: { createdAt: 1, depth: 0, isSubagent: false, cwd: '/p' },
        },
      ],
    })
    const { host, root } = await mount(<Projects data={data} unit="km" t={t} />)
    expect(host.querySelector('[data-project-sessions]')).toBeNull()
    ;(host.querySelector('[data-project-toggle="/p"]') as HTMLButtonElement).click()
    await settle()
    expect(host.querySelector('[data-project-sessions="/p"]')).toBeTruthy()
    expect(host.textContent).toContain('sess-123')
    root.unmount()
    host.remove()
  })
})

describe('Detail（P4 Task 3）', () => {
  it('空数据显式空态', async () => {
    const { host, root } = await mount(<Detail data={base({})} unit="km" t={t} />)
    expect(host.querySelector('[data-detail-empty]')).toBeTruthy()
    root.unmount()
    host.remove()
  })

  it('渲染每日行与合计行', async () => {
    const data = base({
      daily: [
        { day: '2026-09-01', ...bucket({ tokens: 10, input: 4, cost: 1 }) },
        { day: '2026-09-02', ...bucket({ tokens: 20, input: 6, cost: 2 }) },
      ],
    })
    const { host, root } = await mount(<Detail data={data} unit="km" t={t} />)
    expect(host.querySelectorAll('[data-detail-row]').length).toBe(2)
    expect(host.querySelector('[data-detail-total]')).toBeTruthy()
    root.unmount()
    host.remove()
  })

  it('合计等于全部行之和（不是首个可见行）', async () => {
    const data = base({
      daily: [
        { day: '2026-09-01', ...bucket({ tokens: 10, input: 4, output: 6, cost: 1 }) },
        { day: '2026-09-02', ...bucket({ tokens: 20, input: 6, output: 14, cost: 2 }) },
      ],
    })
    const { host, root } = await mount(<Detail data={data} unit="km" t={t} />)
    const total = host.querySelector('[data-detail-total]')!
    const cells = Array.from(total.querySelectorAll('td')).map((c) => c.textContent)
    // 30 tokens / 10 input / 20 output / ¥3.00
    expect(cells[1]).toBe('30')
    expect(cells[2]).toBe('10')
    expect(cells[4]).toBe('20')
    expect(cells[6]).toBe('¥3.00')
    root.unmount()
    host.remove()
  })

  it('点列头按该列排序并在 aria-sort 上反映', async () => {
    const data = base({
      daily: [
        { day: '2026-09-01', ...bucket({ tokens: 10 }) },
        { day: '2026-09-02', ...bucket({ tokens: 20 }) },
      ],
    })
    const { host, root } = await mount(<Detail data={data} unit="km" t={t} />)
    const head = host.querySelector('[data-detail-sort="tokens"]') as HTMLButtonElement
    head.click()
    await settle()
    const order = Array.from(host.querySelectorAll('[data-detail-row]')).map((e) =>
      e.getAttribute('data-detail-row'),
    )
    expect(order).toEqual(['2026-09-02', '2026-09-01'])
    head.click()
    await settle()
    expect(
      Array.from(host.querySelectorAll('[data-detail-row]')).map((e) =>
        e.getAttribute('data-detail-row'),
      ),
    ).toEqual(['2026-09-01', '2026-09-02'])
    root.unmount()
    host.remove()
  })
})
