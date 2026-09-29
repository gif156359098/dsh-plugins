// @vitest-environment jsdom
import { describe, expect, it } from 'vitest'
import { createRoot } from 'react-dom/client'
import { buildTrend } from '../src/client/viz/trend-model'
import { TrendChart } from '../src/client/viz/trend'
import { CompositionBar } from '../src/client/viz/composition-bar'

const t = (k: string) => k
const settle = () => new Promise((resolve) => setTimeout(resolve, 0))

const row = (over: Record<string, unknown> = {}) =>
  ({
    day: '2026-09-01',
    requests: 1,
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
  }) as never

async function mount(node: JSX.Element) {
  const host = document.createElement('div')
  document.body.appendChild(host)
  const root = createRoot(host)
  root.render(node)
  await settle()
  return { host, root }
}

describe('TrendChart（P3 Task 3）', () => {
  it('每个日桶一根柱，段键落在 data-trend-seg 上', async () => {
    const buckets = buildTrend(
      [row({ input: 10, output: 5 }), row({ day: '2026-09-02', input: 20 })],
      'tokens',
    )
    const { host, root } = await mount(
      <TrendChart buckets={buckets} metric="tokens" unit="km" t={t} />,
    )
    expect(Array.from(host.querySelectorAll('[data-trend-bar]')).length).toBe(2)
    expect(
      Array.from(host.querySelectorAll('[data-trend-bar="2026-09-01"] [data-trend-seg]')).map((e) =>
        e.getAttribute('data-trend-seg'),
      ),
    ).toEqual(['input', 'output'])
    root.unmount()
    host.remove()
  })

  it('段高按"占全图最大值"的比例算（最大桶的段占满）', async () => {
    const buckets = buildTrend(
      [row({ input: 50 }), row({ day: '2026-09-02', input: 25 })],
      'tokens',
    )
    const { host, root } = await mount(
      <TrendChart buckets={buckets} metric="tokens" unit="km" t={t} />,
    )
    const segs = Array.from(host.querySelectorAll('[data-trend-seg]')) as HTMLElement[]
    expect(segs[0].style.height).toBe('100%')
    expect(segs[1].style.height).toBe('50%')
    root.unmount()
    host.remove()
  })

  it('空桶数组渲染空态而不是抛错', async () => {
    const { host, root } = await mount(<TrendChart buckets={[]} metric="tokens" unit="km" t={t} />)
    expect(host.querySelector('[data-trend-empty]')).toBeTruthy()
    expect(host.querySelectorAll('[data-trend-bar]').length).toBe(0)
    root.unmount()
    host.remove()
  })

  it('全 0 数据不产生 "NaN%"', async () => {
    const buckets = buildTrend([row()], 'tokens')
    const { host, root } = await mount(
      <TrendChart buckets={buckets} metric="cost" unit="km" t={t} />,
    )
    const html = host.innerHTML
    expect(html).not.toContain('NaN')
    root.unmount()
    host.remove()
  })
})

describe('CompositionBar（P3 Task 3）', () => {
  it('段宽按占比，图例给百分比', async () => {
    const { host, root } = await mount(
      <CompositionBar
        format={(v) => String(v)}
        items={[
          { key: 'a', label: 'A', value: 75, colorVar: '--tt-seg-input' },
          { key: 'b', label: 'B', value: 25, colorVar: '--tt-seg-cache' },
        ]}
      />,
    )
    const segs = Array.from(host.querySelectorAll('[data-composition-seg]')) as HTMLElement[]
    expect(segs[0].style.width).toBe('75%')
    expect(segs[1].style.width).toBe('25%')
    expect(host.textContent).toContain('75.0%')
    root.unmount()
    host.remove()
  })

  it('全部为 0 时整条不渲染（不显示一根空槽）', async () => {
    const { host, root } = await mount(
      <CompositionBar
        format={(v) => String(v)}
        items={[{ key: 'a', label: 'A', value: 0, colorVar: '--tt-seg-input' }]}
      />,
    )
    expect(host.querySelector('[data-composition-seg]')).toBeNull()
    root.unmount()
    host.remove()
  })
})
