// @vitest-environment jsdom
// 设置行版本徽标（SettingsTriggerContent，覆盖官方 settings.trigger）：
// 宽行 = 图标 +「设置」label + 右端 v 前缀版本号；版本不可确定 → 仅 label（官方视觉）；
// 窄轨 = 仅图标（版本在 title 提示）。
import { describe, it, expect, afterEach } from 'vitest'
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { SettingsTriggerContent } from '../src/client/settings-trigger'

declare global {
  interface Window {
    IS_REACT_ACT_ENVIRONMENT?: boolean
  }
}
window.IS_REACT_ACT_ENVIRONMENT = true

const t = (key: string, params?: Record<string, unknown>): string =>
  params === undefined ? key : `${key}:${JSON.stringify(params)}`

describe('SettingsTriggerContent 设置行版本徽标', () => {
  let container: HTMLDivElement
  let root: Root

  afterEach(async () => {
    await act(async () => {
      root?.unmount()
    })
    container?.remove()
  })

  async function mount(version: () => Promise<string | null>, wide = true): Promise<void> {
    container = document.createElement('div')
    document.body.appendChild(container)
    root = createRoot(container)
    await act(async () => {
      root.render(<SettingsTriggerContent wide={wide} version={version} t={t} />)
      await new Promise((r) => setTimeout(r, 0))
    })
  }

  it('宽行：图标 +「设置」label + v 前缀版本号徽标（title 完整提示）', async () => {
    await mount(async () => '0.1.3-alpha.2')
    expect(container.textContent).toContain('version.trigger')
    expect(container.textContent).toContain('v0.1.3-alpha.2')
    const badge = Array.from(container.querySelectorAll('[title]')).find((el) =>
      el.getAttribute('title')?.includes('v0.1.3-alpha.2'),
    )
    expect(badge).not.toBeUndefined()
  })

  it('版本已带 v 前缀时不重复', async () => {
    await mount(async () => 'v0.1.3-alpha.2')
    expect(container.textContent).toContain('v0.1.3-alpha.2')
    expect(container.textContent?.split('v0.1.3-alpha.2').length).toBe(2)
  })

  it('版本不可确定（null）→ 仅图标 + label（无徽标，视觉同官方）', async () => {
    await mount(async () => null)
    expect(container.textContent).toContain('version.trigger')
    expect(container.textContent).not.toContain('v0.1.3-alpha.2')
    expect(container.querySelector('svg')).not.toBeNull()
  })

  it('窄轨（wide=false）：仅图标，版本在 title 提示', async () => {
    await mount(async () => '0.1.3-alpha.2', false)
    expect(container.textContent).not.toContain('version.trigger')
    const titled = container.querySelector('[title]')
    expect(titled).not.toBeNull()
    expect(titled?.getAttribute('title')).toContain('v0.1.3-alpha.2')
    expect(container.querySelector('svg')).not.toBeNull()
  })
})
