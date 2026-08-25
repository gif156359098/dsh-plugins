// @vitest-environment jsdom
// 首次弹窗创建失败：正文显示服务端错误原因（review Finding：错误曾被吞——modal
// 失败时保持打开但不显示原因；prompt.ts 的 onDone result 已带 error 字段，
// FirstRunPromptOverlay 渲染它）。
import { describe, it, expect, afterEach, vi } from 'vitest'
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { FirstRunPromptOverlay, createPromptStore } from '../src/client/index'
import type { PromptResult, PromptView } from '../src/client/prompt'

;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true

const t = (key: string, params?: Record<string, unknown>): string =>
  params === undefined ? key : `${key}:${JSON.stringify(params)}`

function findButton(container: HTMLElement, label: string): HTMLButtonElement {
  // 按钮文案是 t(key) 的返回：stub 原样返回 key，创建钮 key 为 card.btnCreate
  const btn = Array.from(container.querySelectorAll('button')).find(
    (b) => b.textContent === label || b.textContent === `card.${label}`,
  )
  if (!btn) throw new Error(`button "${label}" not found`)
  return btn as HTMLButtonElement
}

describe('FirstRunPromptOverlay 错误透出', () => {
  let container: HTMLDivElement
  let root: Root

  afterEach(async () => {
    await act(async () => {
      root?.unmount()
    })
    container?.remove()
  })

  async function mount(createShortcut: () => Promise<PromptResult>): Promise<PromptView> {
    const store = createPromptStore()
    const view: PromptView = { action: 'create', onDone: vi.fn() }
    store.set(view)
    container = document.createElement('div')
    document.body.appendChild(container)
    root = createRoot(container)
    await act(async () => {
      root.render(<FirstRunPromptOverlay store={store} t={t} createShortcut={createShortcut} />)
      await new Promise((r) => setTimeout(r, 0))
    })
    return view
  }

  it('创建失败：正文显示错误原因，onDone 收到失败结果（弹窗保持打开）', async () => {
    const view = await mount(async () => ({
      ok: false,
      error: '壳二进制未找到（请先安装 @gif156359098/dsh-desktop-shell）',
    }))
    await act(async () => {
      findButton(container, 'btnCreate').click()
      await new Promise((r) => setTimeout(r, 0))
    })
    expect(container.textContent).toContain('壳二进制未找到')
    expect(view.onDone).toHaveBeenCalledWith({
      ok: false,
      error: '壳二进制未找到（请先安装 @gif156359098/dsh-desktop-shell）',
    })
  })

  it('创建成功：不显示错误', async () => {
    await mount(async () => ({ ok: true }))
    await act(async () => {
      findButton(container, 'btnCreate').click()
      await new Promise((r) => setTimeout(r, 0))
    })
    expect(container.textContent).not.toContain('创建失败')
  })
})
