// @vitest-environment jsdom
import { describe, expect, it, vi } from 'vitest'
import { createRoot } from 'react-dom/client'
import { TabBar, TAB_IDS } from '../src/client/tabs/tab-bar'

const t = (k: string) => k
const settle = () => new Promise((resolve) => setTimeout(resolve, 0))

async function render(active: (typeof TAB_IDS)[number], onChange = vi.fn()) {
  const host = document.createElement('div')
  document.body.appendChild(host)
  const root = createRoot(host)
  root.render(<TabBar active={active} onChange={onChange} t={t} />)
  await settle()
  return { host, root, onChange }
}

describe('TabBar（P3 Task 2）', () => {
  it('渲染四个 tab，顺序与 TAB_IDS 一致', async () => {
    const { host, root } = await render('overview')
    const tabs = Array.from(host.querySelectorAll('[data-usage-tab]'))
    expect(tabs.map((el) => el.getAttribute('data-usage-tab'))).toEqual([
      'overview',
      'sessions',
      'projects',
      'detail',
    ])
    root.unmount()
    host.remove()
  })

  it('当前项 aria-selected=true，其余 false', async () => {
    const { host, root } = await render('projects')
    for (const id of TAB_IDS) {
      expect(
        host.querySelector('[data-usage-tab="' + id + '"]')!.getAttribute('aria-selected'),
      ).toBe(id === 'projects' ? 'true' : 'false')
    }
    root.unmount()
    host.remove()
  })

  it('点击回调目标 id', async () => {
    const { host, root, onChange } = await render('overview')
    ;(host.querySelector('[data-usage-tab="detail"]') as HTMLButtonElement).click()
    expect(onChange).toHaveBeenCalledWith('detail')
    root.unmount()
    host.remove()
  })

  it('tablist 语义完整（role=tablist + 每个 tab 是 button）', async () => {
    const { host, root } = await render('overview')
    const nav = host.querySelector('nav')
    expect(nav?.getAttribute('role')).toBe('tablist')
    for (const el of Array.from(host.querySelectorAll('[data-usage-tab]'))) {
      expect(el.tagName).toBe('BUTTON')
      expect(el.getAttribute('role')).toBe('tab')
    }
    root.unmount()
    host.remove()
  })
})
