// @vitest-environment jsdom
// 服务地址行渲染测试（2026-08-29 动态端口配套）：运行中显示 URL + 徽标 + 复制按钮；
// 未运行显示"未启动"；查询失败保持占位。复制按钮写入剪贴板并提示"已复制"。
// 通过 globalThis.fetch stub 驱动真实 config-api 与 CardView 渲染（jsdom）。
import { describe, it, expect, beforeEach, afterEach } from 'vitest'
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import type { DesktopConfig } from '../src/config-store'
import { CardView, createCardModel } from '../src/client/card'
import {
  getConfig,
  putConfig,
  shortcutStatus,
  shortcutAction,
  serviceStatus,
  type ServiceStatus,
} from '../src/client/config-api'

;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true

const base: DesktopConfig = {
  shortcut: { location: 'desktop' },
  server: { autoStart: false, closeToTray: false },
  notifications: {
    enabled: true,
    approval: true,
    question: true,
    taskDone: true,
    taskFail: true,
    waitForSubagents: true,
    channel: 'shell',
  },
  ui: { promptedOnce: false },
  splash: { bingWallpaper: true },
}

const t = (key: string, params?: Record<string, unknown>): string =>
  params === undefined ? key : `${key}:${JSON.stringify(params)}`

function json(body: unknown) {
  return { ok: true, json: async () => body }
}

describe('CardView 服务地址行', () => {
  let container: HTMLDivElement
  let root: Root
  let serviceValue: ServiceStatus
  let serviceFail: boolean
  let copied: string | null
  let copyCalls: number
  const originalFetch = globalThis.fetch
  const originalClipboard = navigator.clipboard

  beforeEach(() => {
    serviceValue = { running: false }
    serviceFail = false
    copied = null
    copyCalls = 0
    globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
      const path = String(input)
      if (path === '/api/dsh-desktop/config') {
        if (init?.method === 'PUT') return json({ ok: true, value: JSON.parse(String(init.body)) })
        return json({ ok: true, value: base })
      }
      if (path === '/api/dsh-desktop/status') return json({ ok: true, created: false, paths: [] })
      if (path === '/api/dsh-desktop/shortcut') return json({ ok: true, result: { ok: true } })
      if (path === '/api/dsh-desktop/service') {
        if (serviceFail) return json({ ok: false, error: { code: 'boom', message: 'boom' } })
        return json({ ok: true, ...serviceValue })
      }
      throw new Error('unexpected fetch: ' + path)
    }) as typeof fetch
    // jsdom 未实现 Clipboard API：stub 记录写入
    Object.defineProperty(navigator, 'clipboard', {
      configurable: true,
      value: {
        writeText: async (text: string) => {
          copyCalls += 1
          copied = text
        },
      },
    })
  })

  afterEach(async () => {
    await act(async () => {
      root?.unmount()
    })
    container?.remove()
    globalThis.fetch = originalFetch
    Object.defineProperty(navigator, 'clipboard', {
      configurable: true,
      value: originalClipboard,
    })
  })

  const flush = (): Promise<void> => new Promise((r) => setTimeout(r, 0))

  async function mountCard(): Promise<void> {
    container = document.createElement('div')
    document.body.appendChild(container)
    root = createRoot(container)
    await act(async () => {
      root.render(
        <CardView
          t={t}
          model={createCardModel({
            get: async () => {
              const r = await getConfig<DesktopConfig>()
              return r.ok && r.value ? r.value : null
            },
            set: async (cfg) => {
              const r = await putConfig(cfg)
              return r.ok
            },
          })}
          shortcutStatus={shortcutStatus}
          shortcutAction={shortcutAction}
          serviceStatus={serviceStatus}
        />,
      )
      await flush()
    })
  }

  async function openCard(): Promise<void> {
    await act(async () => {
      ;(container.querySelector('button[aria-expanded]') as HTMLButtonElement).click()
      await flush()
    })
  }

  const urlText = (): string | null => container.querySelector('.dsd-url')?.textContent ?? null

  it('未运行：显示"未启动"，无 URL/复制按钮', async () => {
    await mountCard()
    await openCard()
    expect(container.textContent).toContain('card.serviceAddress')
    expect(container.textContent).toContain('card.serviceNotRunning')
    expect(urlText()).toBeNull()
    expect(container.querySelector('.dsd-btnCopy')).toBeNull()
  })

  it('运行中：显示 URL + 运行中徽标 + 复制按钮', async () => {
    serviceValue = { running: true, url: 'http://127.0.0.1:43987', port: 43987, source: 'shell' }
    await mountCard()
    await openCard()
    expect(urlText()).toBe('http://127.0.0.1:43987')
    expect(container.textContent).toContain('card.serviceRunning')
    expect(container.querySelector('.dsd-btnCopy')).not.toBeNull()
    expect(container.textContent).not.toContain('card.serviceNotRunning')
  })

  it('查询失败：保持占位（…），不误报未启动', async () => {
    serviceFail = true
    await mountCard()
    await openCard()
    expect(container.textContent).not.toContain('card.serviceNotRunning')
    expect(urlText()).toBeNull()
  })

  it('复制按钮写入剪贴板并提示已复制', async () => {
    serviceValue = { running: true, url: 'http://127.0.0.1:43987', port: 43987 }
    await mountCard()
    await openCard()
    await act(async () => {
      ;(container.querySelector('.dsd-btnCopy') as HTMLButtonElement).click()
      await flush()
    })
    expect(copyCalls).toBe(1)
    expect(copied).toBe('http://127.0.0.1:43987')
    expect(container.querySelector('[role="status"]')?.textContent).toBe('card.copied')
  })

  it('每次展开重新查询（拿到最新动态端口地址）', async () => {
    serviceValue = { running: false }
    await mountCard()
    await openCard()
    expect(container.textContent).toContain('card.serviceNotRunning')
    // 收起再展开：service 状态变化（壳重启换了端口）
    serviceValue = { running: true, url: 'http://127.0.0.1:51234', port: 51234, source: 'shell' }
    await act(async () => {
      ;(container.querySelector('button[aria-expanded]') as HTMLButtonElement).click()
      await flush()
    })
    await openCard()
    expect(urlText()).toBe('http://127.0.0.1:51234')
  })
})
