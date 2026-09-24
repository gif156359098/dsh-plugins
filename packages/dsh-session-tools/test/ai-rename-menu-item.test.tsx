// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest'
import { createRoot } from 'react-dom/client'
import { flushSync } from 'react-dom'
import { AiRenameMenuItem, type AiRenameMenuItemProps } from '../src/client/AiRenameMenuItem.js'

/**
 * 「AI 重命名」菜单行的行为钉子。
 *
 * 迁移前该菜单项由 DOM 注入器手搓原生 button（自绘类名 + 内联 SVG + dispatchEvent(Escape)
 * 关菜单）；迁移后是官方 slot 的普通 entry，渲染官方 MenuItemButton。本文件断言的是
 * **迁移后仍然成立的三条契约**：角色/文案/图标来自官方组件、关菜单先于动作、禁用态由
 * 会话投影决定（避免用户点了才吃 host 侧的 400 empty-session）。
 */

type Summary = { running?: boolean; blank?: boolean }
const hosts: HTMLElement[] = []

afterEach(() => {
  for (const host of hosts.splice(0)) host.remove()
})

/** 按官方渲染边界给 entry 备料：owner share + 菜单开合 hook + 会话投影 hook + 注入面 + locale 席位。 */
function renderItem(summary?: Summary) {
  const host = document.createElement('div')
  document.body.appendChild(host)
  hosts.push(host)
  const root = createRoot(host)
  const calls: string[] = []
  const setMenuOpen = vi.fn(() => calls.push('close-menu'))
  const rename = vi.fn(() => calls.push('rename'))
  const snapshot = { byId: summary === undefined ? {} : { s1: summary } }
  const props = {
    sessionId: 's1',
    displayTitle: 'Title',
    // 「菜单已打开」这一种 occurrence：hook 由 holder 的 hookContext 绑定，这里直接给状态对。
    useMenuOpenState: () => [true, setMenuOpen],
    useSessions: (selector: (state: unknown) => unknown) => selector(snapshot),
    rename,
    t: (key: string) => key,
  } as unknown as AiRenameMenuItemProps
  // createRoot 渲染是异步调度的，flushSync 同步提交，测试才能立即查询 DOM
  flushSync(() => {
    root.render(<AiRenameMenuItem {...props} />)
  })
  const button = (): HTMLButtonElement => host.querySelector('button') as HTMLButtonElement
  return { host, root, button, setMenuOpen, rename, calls }
}

describe('AiRenameMenuItem', () => {
  it('渲染官方 MenuItemButton 形态：role=menuitem + 图标 + locale 文案', () => {
    const { button } = renderItem({ running: false, blank: false })
    const el = button()
    expect(el).not.toBeNull()
    // 官方组件自带 role：菜单列表的键盘遍历与选后焦点返回都读这个 DOM 契约
    expect(el.getAttribute('role')).toBe('menuitem')
    expect(el.textContent).toBe('menu.aiRename')
    // 图标来自官方 IconListPenOutlineRegular，不再手写内联 SVG
    expect(el.querySelector('svg')).not.toBeNull()
    expect(el.disabled).toBe(false)
  })

  it('点击：先关菜单再触发重命名（官方契约：closing 是 entry 的责任）', () => {
    const { button, calls, rename } = renderItem({ running: false, blank: false })
    button().click()
    expect(calls).toEqual(['close-menu', 'rename'])
    expect(rename).toHaveBeenCalledWith('s1')
  })

  it('运行中会话：置灰', () => {
    expect(renderItem({ running: true, blank: false }).button().disabled).toBe(true)
  })

  it('空白新会话：置灰（无内容可总结，host 侧回 400 empty-session）', () => {
    expect(renderItem({ running: false, blank: true }).button().disabled).toBe(true)
  })

  it('会话不在投影里：置灰', () => {
    expect(renderItem(undefined).button().disabled).toBe(true)
  })
})
