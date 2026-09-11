// @vitest-environment jsdom
// 保存失败与排队保存的竞态回归测试（review Finding，Important）：
// 1) PUT 失败不得在保存链内重读——重读快照早于后续排队 PUT，会把用户新保存的
//    设置从 UI 覆盖掉，之后的全量 PUT 基于陈旧 UI 构造，服务端被静默回退；
// 2) 重读必须发生在所有排队 PUT 之后，UI 与服务端最终一致；
// 3) 重读失败：保留错误提示，不覆盖 UI（不把乐观值抹掉）。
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

describe('CardView 保存链竞态（review Finding）', () => {
  let container: HTMLDivElement
  let root: Root
  let serverState: DesktopConfig
  let calls: string[]
  let putBodies: unknown[]
  let putCount: number
  let failNextConfigGet: boolean
  let shortcutResult: unknown
  let resolvePut1!: (verdict: unknown) => void
  let put1Gate!: Promise<unknown>
  const originalFetch = globalThis.fetch

  beforeEach(() => {
    serverState = structuredClone(base)
    calls = []
    putBodies = []
    putCount = 0
    failNextConfigGet = false
    shortcutResult = { ok: true, result: { ok: true } }
    put1Gate = new Promise<unknown>((resolve) => {
      resolvePut1 = resolve
    })
    globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
      const path = String(input)
      calls.push(`${init?.method ?? 'GET'} ${path}`)
      if (path === '/api/dsh-desktop/config') {
        if (init?.method === 'PUT') {
          putCount += 1
          const body = JSON.parse(String(init.body))
          putBodies.push(body)
          if (putCount === 1) {
            // 第一个 PUT（PUT1）挂起，由测试放行：放行值 "fail" → 失败
            const verdict = await put1Gate
            if (verdict !== 'fail') {
              serverState = body
              return json({ ok: true, value: body })
            }
            return json({ ok: false, error: { code: 'write-failed', message: 'boom' } })
          }
          serverState = body
          return json({ ok: true, value: body })
        }
        if (failNextConfigGet) {
          failNextConfigGet = false
          return json({ ok: false, error: { code: 'read-failed', message: 'boom' } })
        }
        return json({ ok: true, value: serverState })
      }
      if (path === '/api/dsh-desktop/status') return json({ ok: true, created: false, paths: [] })
      if (path === '/api/dsh-desktop/shortcut') return json(shortcutResult)
      if (path === '/api/dsh-desktop/service') return json({ ok: true, running: false })
      throw new Error('unexpected fetch: ' + path)
    }) as typeof fetch
  })

  afterEach(async () => {
    await act(async () => {
      root?.unmount()
    })
    container?.remove()
    globalThis.fetch = originalFetch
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

  /** 展开卡片（默认折叠，body 里的开关只有展开后才渲染） */
  async function openCard(): Promise<void> {
    await act(async () => {
      ;(container.querySelector('button[aria-expanded]') as HTMLButtonElement).click()
      await flush()
    })
  }

  async function toggle(id: string): Promise<void> {
    await act(async () => {
      ;(container.querySelector(`#${id}`) as HTMLInputElement).click()
      await flush()
    })
  }

  it('PUT1 失败 + 排队 PUT2：重读在 PUT2 之后，UI 与服务端一致，后续保存不回退', async () => {
    await mountCard()
    await openCard()
    // 切换 A（autoStart）→ PUT1 挂起（gate 未放行）
    await toggle('dsh-desktop-server-auto-start')
    expect(putCount).toBe(1)
    // 切换 B（closeToTray）→ PUT2 排队（PUT1 尚未结算）
    await toggle('dsh-desktop-server-close-to-tray')
    expect(putCount).toBe(1) // PUT2 还在队列里，未发出
    // 放行 PUT1：失败
    await act(async () => {
      resolvePut1('fail')
      await flush()
    })
    // 调用序列：重读 GET 必须发生在两次 PUT 之后（链排空后才重读）
    expect(calls).toEqual([
      'GET /api/dsh-desktop/config',
      'GET /api/dsh-desktop/status',
      'GET /api/dsh-desktop/service',
      'PUT /api/dsh-desktop/config',
      'PUT /api/dsh-desktop/config',
      'GET /api/dsh-desktop/config',
    ])
    // UI 反映 PUT2 后的服务端状态（A 开、B 开），服务端未被回退
    expect(
      (container.querySelector('#dsh-desktop-server-auto-start') as HTMLInputElement).checked,
    ).toBe(true)
    expect(
      (container.querySelector('#dsh-desktop-server-close-to-tray') as HTMLInputElement).checked,
    ).toBe(true)
    expect(serverState.server.autoStart).toBe(true)
    expect(serverState.server.closeToTray).toBe(true)
    // 再触发一次保存：payload 包含 PUT2 的设置（不回退）
    await toggle('dsh-desktop-notify-enabled')
    const lastBody = putBodies[putBodies.length - 1] as DesktopConfig
    expect(lastBody.server.closeToTray).toBe(true)
    expect(lastBody.server.autoStart).toBe(true)
    expect(lastBody.notifications.enabled).toBe(false)
  })

  it('PUT 失败且无排队：链排空后重读成功，UI 与服务端一致', async () => {
    // 先放行 gate（"fail"），切换时才失败
    await act(async () => {
      resolvePut1('fail')
      await flush()
    })
    await mountCard()
    await openCard()
    await toggle('dsh-desktop-server-auto-start')
    // 调用序列：PUT 失败后链排空 → 一次重读 GET
    expect(calls).toEqual([
      'GET /api/dsh-desktop/config',
      'GET /api/dsh-desktop/status',
      'GET /api/dsh-desktop/service',
      'PUT /api/dsh-desktop/config',
      'GET /api/dsh-desktop/config',
    ])
    // 重读成功 → UI 被刷新为服务端权威状态（autoStart 仍是关）
    expect(
      (container.querySelector('#dsh-desktop-server-auto-start') as HTMLInputElement).checked,
    ).toBe(false)
    expect(serverState.server.autoStart).toBe(false)
  })

  it('PUT 失败 + 重读失败：保留错误提示，不覆盖 UI', async () => {
    await act(async () => {
      resolvePut1('fail')
      await flush()
    })
    await mountCard()
    await openCard()
    // 只在重读 GET 时失败（mount 的首次 GET 必须成功，否则表单都不渲染）
    failNextConfigGet = true
    await toggle('dsh-desktop-server-auto-start')
    expect(calls).toEqual([
      'GET /api/dsh-desktop/config',
      'GET /api/dsh-desktop/status',
      'GET /api/dsh-desktop/service',
      'PUT /api/dsh-desktop/config',
      'GET /api/dsh-desktop/config',
    ])
    // 重读失败（GET 返回 ok:false）→ 不覆盖乐观 UI，保留 saveFailed 提示
    expect(
      (container.querySelector('#dsh-desktop-server-auto-start') as HTMLInputElement).checked,
    ).toBe(true)
    expect(container.querySelector('[role="status"]')?.textContent).toBe('card.saveFailed')
  })

  it('快捷方式创建失败：提示渲染具体错误原因（review Finding）', async () => {
    shortcutResult = {
      ok: true,
      result: { ok: false, error: '壳二进制未找到（请先安装 @gif156359098/dsh-desktop-shell）' },
    }
    await mountCard()
    await openCard()
    const createBtn = Array.from(container.querySelectorAll('button')).find(
      (b) => b.textContent === 'btnCreate' || b.textContent === 'card.btnCreate',
    )
    expect(createBtn).toBeDefined()
    await act(async () => {
      ;(createBtn as HTMLButtonElement).click()
      await flush()
    })
    // actionFailedReason 键 + 服务端错误原文（params 插值）
    expect(container.querySelector('[role="status"]')?.textContent).toContain('壳二进制未找到')
  })

  it('封面壁纸开关渲染并保存（默认开启 → 关闭）', async () => {
    await mountCard()
    await openCard()
    const input = container.querySelector('#dsh-desktop-splash-bing-wallpaper') as HTMLInputElement
    expect(input).not.toBeNull()
    expect(input.checked).toBe(true)
    await toggle('dsh-desktop-splash-bing-wallpaper')
    const lastBody = putBodies[putBodies.length - 1] as DesktopConfig
    expect(lastBody.splash.bingWallpaper).toBe(false)
  })

  it('「等核验子代理结束后再提醒」开关渲染并保存（默认开启 → 关闭）', async () => {
    await mountCard()
    await openCard()
    const input = container.querySelector('#dsh-desktop-notify-wait-subagents') as HTMLInputElement
    expect(input).not.toBeNull()
    expect(input.checked).toBe(true)
    await toggle('dsh-desktop-notify-wait-subagents')
    const lastBody = putBodies[putBodies.length - 1] as DesktopConfig
    expect(lastBody.notifications.waitForSubagents).toBe(false)
  })
})
