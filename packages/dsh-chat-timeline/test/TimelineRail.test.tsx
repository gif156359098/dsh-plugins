// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest'
import { createRoot } from 'react-dom/client'
import { TimelineRail, type TimelineRailProps } from '../src/client/TimelineRail.js'
import styles from '../src/client/rail.module.css'

const t = (k: string) => k

const base: TimelineRailProps = {
  entries: [
    { seq: 1, time: 1000, preview: 'a' },
    { seq: 2, time: 2000, preview: 'b' },
  ],
  tops: [
    { seq: 1, top: 0 },
    { seq: 2, top: 400 },
  ],
  currentSeq: 1,
  viewportHeight: 600,
  side: 'right',
  hidden: false,
  t,
  onJump: () => {},
}

function render(props: TimelineRailProps) {
  const host = document.createElement('div')
  document.body.appendChild(host)
  const root = createRoot(host)
  root.render(<TimelineRail {...props} />)
  return { host, root }
}

async function waitForRail(host: HTMLElement) {
  await vi.waitFor(() => {
    expect(host.querySelector('[role="navigation"]')).toBeTruthy()
  })
}

afterEach(() => {
  document.body.innerHTML = ''
})

describe('TimelineRail', () => {
  it('渲染竖轨：每条条目一个指示线，带 aria-label 与 top 定位', async () => {
    const { host } = render(base)
    await waitForRail(host)
    const nav = host.querySelector('[role="navigation"]')!
    expect(nav.getAttribute('aria-label')).toBe(t('rail.aria'))
    const ticks = nav.querySelectorAll('[' + 'data-tick' + ']')
    expect(ticks.length).toBe(2)
    expect((ticks[0] as HTMLElement).style.top).toBe('0px')
    expect((ticks[1] as HTMLElement).style.top).toBe('400px')
  })

  it('currentSeq 的指示线带 current 类', async () => {
    const { host } = render(base)
    await waitForRail(host)
    const current = host.querySelector('[' + 'data-tick' + '].' + styles.current)
    expect(current).toBeTruthy()
  })

  it('hidden 时整轨隐藏', async () => {
    const { host } = render({ ...base, hidden: true })
    await waitForRail(host)
    const nav = host.querySelector('[role="navigation"]')!
    expect(nav.classList.contains(styles.hidden)).toBe(true)
  })

  it('side=left 时加 railLeft 类', async () => {
    const { host } = render({ ...base, side: 'left' })
    await waitForRail(host)
    const nav = host.querySelector('[role="navigation"]')!
    expect(nav.classList.contains(styles.railLeft)).toBe(true)
  })

  it('点击指示线触发 onJump', async () => {
    const onJump = vi.fn()
    const { host } = render({ ...base, onJump })
    await waitForRail(host)
    const ticks = host.querySelectorAll('[' + 'data-tick' + ']')
    ;(ticks[1] as HTMLElement).click()
    expect(onJump).toHaveBeenCalledWith(2)
  })

  it('悬停竖轨展开预览面板，再悬停面板条目也触发 onJump', async () => {
    const onJump = vi.fn()
    const { host } = render({ ...base, onJump })
    await waitForRail(host)
    const nav = host.querySelector('[role="navigation"]')!
    // React 18 的 onPointerEnter 由 pointerover/pointerout 驱动（原生
    // pointerenter 不冒泡、React 不监听），jsdom 测试派发 pointerover。
    nav.dispatchEvent(new MouseEvent('pointerover', { bubbles: true }))
    await vi.waitFor(() => {
      expect(host.querySelector('[' + 'data-preview' + ']')).toBeTruthy()
    })
    const items = host.querySelectorAll('[' + 'data-preview' + ']')
    expect(items.length).toBe(2)
    ;(items[0] as HTMLElement).click()
    expect(onJump).toHaveBeenCalledWith(1)
  })

  it('键盘 Enter 在指示线上触发跳转', async () => {
    const onJump = vi.fn()
    const { host } = render({ ...base, onJump })
    await waitForRail(host)
    const tick = host.querySelector('[' + 'data-tick' + ']') as HTMLElement
    tick.focus()
    tick.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }))
    expect(onJump).toHaveBeenCalledWith(1)
  })
})
