// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest'
import { createRoot } from 'react-dom/client'
import { TimelineRail, type TimelineRailProps } from '../src/client/TimelineRail.js'
import styles from '../src/client/rail.module.css'

const t = (k: string) => k

const base: TimelineRailProps = {
  entries: [
    { seq: 1, time: 1000, preview: '第一条消息预览' },
    { seq: 2, time: 2000, preview: '第二条消息预览' },
  ],
  currentSeq: 1,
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
  it('渲染竖轨：每条条目一个等距项（横线 + 预览文字），无 top 定位', async () => {
    const { host } = render(base)
    await waitForRail(host)
    const nav = host.querySelector('[role="navigation"]')!
    expect(nav.getAttribute('aria-label')).toBe(t('rail.aria'))
    const items = nav.querySelectorAll('[' + 'data-tick' + ']')
    expect(items.length).toBe(2)
    for (const item of Array.from(items)) {
      expect((item as HTMLElement).style.top).toBe('')
      // 每项 = 指示线容器 + 预览文字
      expect(item.querySelector('.' + styles.ind)).toBeTruthy()
      expect(item.querySelector('.' + styles.ind + ' .' + styles.line)).toBeTruthy()
      expect(item.querySelector('.' + styles.title)).toBeTruthy()
    }
  })

  it('currentSeq 的项带 itemActive 类', async () => {
    const { host } = render(base)
    await waitForRail(host)
    const active = host.querySelector('[' + 'data-tick' + '].' + styles.itemActive)
    expect(active).toBeTruthy()
  })

  it('hidden 时整轨隐藏', async () => {
    const { host } = render({ ...base, hidden: true })
    await waitForRail(host)
    const nav = host.querySelector('[role="navigation"]')!
    expect(nav.classList.contains(styles.hidden)).toBe(true)
  })

  it('side=left 时面板向右展开（wrapLeft + itemLeft）', async () => {
    const { host } = render({ ...base, side: 'left' })
    await waitForRail(host)
    const nav = host.querySelector('[role="navigation"]')!
    expect(nav.querySelector('.' + styles.wrapLeft)).toBeTruthy()
    expect(nav.querySelector('.' + styles.itemLeft)).toBeTruthy()
  })

  it('消息超过 8 条时面板固定宽度（wrapMax）', async () => {
    const many = Array.from({ length: 9 }, (_, i) => ({
      seq: i + 1,
      time: (i + 1) * 1000,
      preview: `m${i + 1}`,
    }))
    const { host } = render({ ...base, entries: many })
    await waitForRail(host)
    const nav = host.querySelector('[role="navigation"]')!
    expect(nav.querySelector('.' + styles.wrapMax)).toBeTruthy()
  })

  it('点击项触发 onJump', async () => {
    const onJump = vi.fn()
    const { host } = render({ ...base, onJump })
    await waitForRail(host)
    const items = host.querySelectorAll('[' + 'data-tick' + ']')
    ;(items[1] as HTMLElement).click()
    expect(onJump).toHaveBeenCalledWith(2)
  })

  it('悬停竖轨展开面板（预览文字由 wrapShow 组合选择器渐显），悬停面板不关闭', async () => {
    const { host } = render(base)
    await waitForRail(host)
    const nav = host.querySelector('[role="navigation"]')!
    // React 18 的 onPointerEnter 由 pointerover/pointerout 驱动（原生
    // pointerenter 不冒泡、React 不监听），jsdom 测试派发 pointerover。
    nav.dispatchEvent(new MouseEvent('pointerover', { bubbles: true }))
    await vi.waitFor(() => {
      expect(host.querySelector('.' + styles.wrapShow)).toBeTruthy()
    })
    // 展开后背景胶囊淡出；预览文字存在于每项内（显隐由 CSS 组合选择器控制，
    // jsdom 不算样式，故断言 DOM 结构而非 opacity）
    expect(host.querySelector('.' + styles.bgHidden)).toBeTruthy()
    expect(host.querySelector('[' + 'data-tick' + '] .' + styles.title)?.textContent).toBe(
      '第一条消息预览',
    )
    // 悬停面板本身不触发关闭（仍在展开态）
    const wrap = host.querySelector('.' + styles.wrap)!
    wrap.dispatchEvent(new MouseEvent('pointerover', { bubbles: true }))
    await new Promise((r) => setTimeout(r, 200)) // 超过 CLOSE_DELAY 150ms
    expect(host.querySelector('.' + styles.wrapShow)).toBeTruthy()
  })

  it('键盘 Enter 在项上触发跳转', async () => {
    const onJump = vi.fn()
    const { host } = render({ ...base, onJump })
    await waitForRail(host)
    const item = host.querySelector('[' + 'data-tick' + ']') as HTMLElement
    item.focus()
    item.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }))
    expect(onJump).toHaveBeenCalledWith(1)
  })

  it('键盘聚焦 tick 展开面板（WCAG 1.4.13：内容在 hover 或 focus 时均可见）', async () => {
    const { host } = render(base)
    await waitForRail(host)
    const item = host.querySelector('[' + 'data-tick' + ']') as HTMLElement
    item.focus()
    await vi.waitFor(() => {
      expect(host.querySelector('.' + styles.wrapShow)).toBeTruthy()
      expect(host.querySelector('.' + styles.bgHidden)).toBeTruthy()
    })
    // 焦点在 rail 内 tick 间移动（Tab）：面板保持展开，不触发延迟关闭
    const second = host.querySelectorAll('[' + 'data-tick' + ']')[1] as HTMLElement
    second.focus()
    await new Promise((r) => setTimeout(r, 200)) // 超过 CLOSE_DELAY 150ms
    expect(host.querySelector('.' + styles.wrapShow)).toBeTruthy()
    // 焦点移出 rail：面板延迟关闭
    ;(document.activeElement as HTMLElement).blur()
    await vi.waitFor(() => {
      expect(host.querySelector('.' + styles.wrapShow)).toBeNull()
    })
  })
})
