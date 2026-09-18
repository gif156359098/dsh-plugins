// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest'
import { createRoot } from 'react-dom/client'
import type { Root } from 'react-dom/client'
import { flushSync } from 'react-dom'
import { SyncPanel } from '../src/client/SyncPanel.js'
import type { SyncApi } from '../src/client/api.js'
import { zh } from '../src/client/locales.js'

const t = (k: string, params?: Record<string, string>): string => {
  let s = zh[k as keyof typeof zh] ?? k
  if (typeof s === 'object') s = ''
  for (const [key, value] of Object.entries(params ?? {})) s = s.replace(`{${key}}`, value)
  return s
}

function api(over: Partial<SyncApi> = {}): SyncApi {
  return {
    status: async () => ({
      ok: true,
      value: {
        loggedIn: false,
        account: null,
        config: { autoSync: true, encryption: { enabled: false, passphrase: null }, clientId: '' },
        lastSyncAt: null,
        lastRemoteAt: null,
        conflict: null,
        error: null,
        syncing: false,
      },
    }),
    startLogin: async () => ({
      ok: true,
      value: { userCode: 'UC', verificationUri: 'https://github.com/login/device', expiresIn: 900 },
    }),
    loginStatus: async () => ({ ok: true, value: { state: 'pending' } }),
    logout: async () => ({ ok: true, value: {} }),
    syncNow: async () => ({ ok: true, value: { result: 'no-change' } }),
    resolveConflict: async () => ({ ok: true, value: { result: 'pushed' } }),
    history: async () => ({ ok: true, value: [] }),
    restore: async () => ({ ok: true, value: { installed: [] } }),
    getConfig: async () => ({
      ok: true,
      value: { autoSync: true, encryption: { enabled: false, passphrase: null }, clientId: '' },
    }),
    setConfig: async () => ({
      ok: true,
      value: { autoSync: true, encryption: { enabled: false, passphrase: null }, clientId: '' },
    }),
    ...over,
  }
}

const mounted: { host: HTMLElement; root: Root }[] = []

function render(node: React.ReactElement): HTMLElement {
  const host = document.createElement('div')
  document.body.appendChild(host)
  const root = createRoot(host)
  flushSync(() => root.render(node))
  mounted.push({ host, root })
  return host
}

// 弹层内容由官方 Modal portal 到 document.body：只 remove host 不解绑根节点会留下
// 上一个用例的 [role="dialog"]（其中还带着上一轮的输入与 role=alert），
// 后续用例查 document 时会命中残留 DOM，故每个用例结束都卸载根节点。
afterEach(() => {
  for (const { host, root } of mounted.splice(0)) {
    flushSync(() => root.unmount())
    host.remove()
  }
})

describe('SyncPanel', () => {
  it('未登录 → 显示登录按钮与 client_id 引导', async () => {
    const host = render(<SyncPanel api={api()} t={t} />)
    await new Promise((resolve) => setTimeout(resolve, 50))
    flushSync(() => {})
    expect(host.textContent).toContain('使用 GitHub 登录')
    expect(host.textContent).toContain('Client ID')
  })
  it('已登录 + 冲突 → 显示冲突区与两个选择按钮', async () => {
    const status = async () => ({
      ok: true as const,
      value: {
        loggedIn: true,
        account: 'tester',
        config: {
          autoSync: true,
          encryption: { enabled: false, passphrase: null },
          clientId: 'cid',
        },
        lastSyncAt: 't1',
        lastRemoteAt: 't2',
        conflict: { localAt: 'a', remoteAt: 'b' },
        error: null,
        syncing: false,
      },
    })
    const host = render(<SyncPanel api={api({ status })} t={t} />)
    await new Promise((resolve) => setTimeout(resolve, 50))
    flushSync(() => {})
    expect(host.textContent).toContain('同步冲突')
    expect(host.textContent).toContain('用本地覆盖云端')
    expect(host.textContent).toContain('用云端覆盖本地')
    expect(host.textContent).toContain('tester')
  })
  it('登录失败 → 显示「重新登录」按钮，点击重新发起登录', async () => {
    const startLogin = vi.fn<SyncApi['startLogin']>()
    startLogin
      .mockResolvedValueOnce({ ok: false, error: { code: 'boom', message: '网络错误' } })
      .mockResolvedValueOnce({
        ok: true,
        value: {
          userCode: 'UC',
          verificationUri: 'https://github.com/login/device',
          expiresIn: 900,
        },
      })
    const getConfig = async () => ({
      ok: true as const,
      value: { autoSync: true, encryption: { enabled: false, passphrase: null }, clientId: 'cid' },
    })
    const host = render(<SyncPanel api={api({ startLogin, getConfig })} t={t} />)
    await new Promise((resolve) => setTimeout(resolve, 50))
    flushSync(() => {})
    const loginBtn = Array.from(host.querySelectorAll('button')).find(
      (b) => b.textContent === '使用 GitHub 登录',
    )
    expect(loginBtn).toBeDefined()
    loginBtn!.click()
    await new Promise((resolve) => setTimeout(resolve, 20))
    flushSync(() => {})
    // 失败态：错误文案 + 重新登录按钮（不再只剩文案、无入口）
    expect(host.textContent).toContain('授权失败')
    const retryBtn = Array.from(host.querySelectorAll('button')).find(
      (b) => b.textContent === '重新登录',
    )
    expect(retryBtn).toBeDefined()
    retryBtn!.click()
    flushSync(() => {})
    expect(startLogin).toHaveBeenCalledTimes(2)
  })
  it('口令弹层内显示还原失败错误（role=alert，不污染账号区）', async () => {
    const encrypted = {
      autoSync: true,
      encryption: { enabled: true, passphrase: 'secret' },
      clientId: 'cid',
    }
    const status = async () => ({
      ok: true as const,
      value: {
        loggedIn: true,
        account: 'tester',
        config: encrypted,
        lastSyncAt: 't1',
        lastRemoteAt: 't2',
        conflict: null,
        error: null,
        syncing: false,
      },
    })
    const getConfig = async () => ({ ok: true as const, value: encrypted })
    const history = async () => ({
      ok: true as const,
      value: [{ version: 'v1', committedAt: 't1' }],
    })
    const restore = vi.fn<SyncApi['restore']>(async () => ({
      ok: false,
      error: { code: 'internal', message: '口令错误' },
    }))
    const host = render(<SyncPanel api={api({ status, getConfig, history, restore })} t={t} />)
    await new Promise((resolve) => setTimeout(resolve, 50))
    flushSync(() => {})
    // 加密态：点历史「还原」→ 弹层
    const restoreLink = Array.from(host.querySelectorAll('button')).find(
      (b) => b.textContent === '还原',
    )
    restoreLink!.click()
    flushSync(() => {})
    const input = document.querySelector(
      '[role="dialog"] input[type="password"]',
    ) as HTMLInputElement
    // React 受控 input：须用 native setter 绕过 value tracker 才能触发 onChange
    const setValue = Object.getOwnPropertyDescriptor(
      window.HTMLInputElement.prototype,
      'value',
    )!.set!
    setValue.call(input, 'wrong')
    input.dispatchEvent(new Event('input', { bubbles: true }))
    flushSync(() => {})
    // 弹层内确认还原（官方 Modal 的 footer 也在 [role="dialog"] 内）
    const confirmBtn = Array.from(
      document.querySelectorAll<HTMLButtonElement>('[role="dialog"] button'),
    ).find((b) => b.textContent === '还原')
    confirmBtn!.click()
    await new Promise((resolve) => setTimeout(resolve, 20))
    flushSync(() => {})
    // 错误显示在弹层内（role=alert），账号区仍为「已登录」
    const alert = document.querySelector('[role="dialog"] [role="alert"]')
    expect(alert).not.toBeNull()
    expect(alert!.textContent).toContain('还原失败')
    expect(alert!.textContent).toContain('口令错误')
    expect(host.textContent).toContain('已登录：tester')
    expect(host.textContent).not.toContain('授权失败')
  })
  it('转换弹层失败 → 显示「转换失败」错误（不复用还原文案）', async () => {
    const encrypted = {
      autoSync: true,
      encryption: { enabled: true, passphrase: 'secret' },
      clientId: 'cid',
    }
    const status = async () => ({
      ok: true as const,
      value: {
        loggedIn: true,
        account: 'tester',
        config: encrypted,
        lastSyncAt: 't1',
        lastRemoteAt: 't2',
        conflict: null,
        error: null,
        syncing: false,
      },
    })
    const getConfig = async () => ({ ok: true as const, value: encrypted })
    const setConfig = vi.fn<SyncApi['setConfig']>(async () => ({
      ok: false,
      error: { code: 'internal', message: '口令错误' },
    }))
    const host = render(<SyncPanel api={api({ status, getConfig, setConfig })} t={t} />)
    await new Promise((resolve) => setTimeout(resolve, 50))
    flushSync(() => {})
    const clearBtn = Array.from(host.querySelectorAll('button')).find(
      (b) => b.textContent === '清除口令',
    )
    clearBtn!.click()
    flushSync(() => {})
    const input = document.querySelector(
      '[role="dialog"] input[type="password"]',
    ) as HTMLInputElement
    const setValue = Object.getOwnPropertyDescriptor(
      window.HTMLInputElement.prototype,
      'value',
    )!.set!
    setValue.call(input, 'wrong')
    input.dispatchEvent(new Event('input', { bubbles: true }))
    flushSync(() => {})
    const convertBtn = Array.from(
      document.querySelectorAll<HTMLButtonElement>('[role="dialog"] button'),
    ).find((b) => b.textContent === '转换为明文')
    convertBtn!.click()
    await new Promise((resolve) => setTimeout(resolve, 20))
    flushSync(() => {})
    const alert = document.querySelector('[role="dialog"] [role="alert"]')
    expect(alert).not.toBeNull()
    expect(alert!.textContent).toContain('转换失败')
    expect(alert!.textContent).toContain('口令错误')
    expect(alert!.textContent).not.toContain('还原失败')
  })
  it('命名空间未就绪（status 为 null）→ 仍渲染（页面自管就绪）', async () => {
    const host = render(<SyncPanel api={api()} t={t} />)
    expect(host.textContent).toContain('设置同步')
  })
  it('加密态点「清除口令」→ 弹出转换确认（convertHint）', async () => {
    const encrypted = {
      autoSync: true,
      encryption: { enabled: true, passphrase: 'secret' },
      clientId: 'cid',
    }
    const status = async () => ({
      ok: true as const,
      value: {
        loggedIn: true,
        account: 'tester',
        config: encrypted,
        lastSyncAt: 't1',
        lastRemoteAt: 't2',
        conflict: null,
        error: null,
        syncing: false,
      },
    })
    const getConfig = async () => ({ ok: true as const, value: encrypted })
    const host = render(<SyncPanel api={api({ status, getConfig })} t={t} />)
    await new Promise((resolve) => setTimeout(resolve, 50))
    flushSync(() => {})
    const clearBtn = Array.from(host.querySelectorAll('button')).find(
      (b) => b.textContent === '清除口令',
    )
    expect(clearBtn).toBeDefined()
    clearBtn!.click()
    flushSync(() => {})
    // 弹层内容 portal 到 document.body，断言改查 document
    const dialog = document.querySelector('[role="dialog"]')
    expect(dialog).not.toBeNull()
    expect(dialog!.textContent).toContain('云端当前为加密备份')
    expect(dialog!.textContent).toContain('转换为明文')
  })
  it('Client ID 暂存：逐键输入不提交，失焦才发一次 PUT', async () => {
    const setConfig = vi.fn<SyncApi['setConfig']>()
    setConfig.mockResolvedValue({
      ok: true,
      value: { autoSync: true, encryption: { enabled: false, passphrase: null }, clientId: 'abc' },
    })
    const host = render(<SyncPanel api={api({ setConfig })} t={t} />)
    await new Promise((resolve) => setTimeout(resolve, 50))
    flushSync(() => {})
    const input = host.querySelector('#dss-client-id') as HTMLInputElement
    expect(input).toBeTruthy()
    // 逐键输入（React 受控输入走原生 setter + input 事件）
    const setValue = (el: HTMLInputElement, value: string) => {
      const setter = Object.getOwnPropertyDescriptor(
        window.HTMLInputElement.prototype,
        'value',
      )?.set
      setter?.call(el, value)
      el.dispatchEvent(new Event('input', { bubbles: true }))
    }
    setValue(input, 'a')
    setValue(input, 'ab')
    setValue(input, 'abc')
    flushSync(() => {})
    // 输入期间零次提交（原实现每键一次 PUT）
    expect(setConfig).not.toHaveBeenCalled()
    // 失焦提交一次（React onBlur 由 focusout 事件委托驱动）
    input.dispatchEvent(new FocusEvent('focusout', { bubbles: true }))
    await vi.waitFor(() => {
      expect(setConfig).toHaveBeenCalledTimes(1)
    })
  })
  it('弹层：role=dialog + aria-modal，Esc 关闭', async () => {
    const encrypted = {
      autoSync: true,
      encryption: { enabled: true, passphrase: 'secret' },
      clientId: 'cid',
    }
    const status = async () => ({
      ok: true as const,
      value: {
        loggedIn: true,
        account: 'tester',
        config: encrypted,
        lastSyncAt: 't1',
        lastRemoteAt: 't2',
        conflict: null,
        error: null,
        syncing: false,
      },
    })
    const history = async () => ({
      ok: true as const,
      value: [{ version: 'v1', committedAt: '2026-01-01T00:00:00Z' }],
    })
    const host = render(<SyncPanel api={api({ status, history })} t={t} />)
    await new Promise((resolve) => setTimeout(resolve, 50))
    flushSync(() => {})
    const restoreBtn = Array.from(host.querySelectorAll('button')).find(
      (b) => b.textContent === '还原',
    )
    restoreBtn!.click()
    flushSync(() => {})
    const dialog = document.querySelector('[role="dialog"]') as HTMLElement
    expect(dialog).toBeTruthy()
    expect(dialog.getAttribute('aria-modal')).toBe('true')
    // Esc 关闭弹层
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }))
    flushSync(() => {})
    expect(document.querySelector('[role="dialog"]')).toBeNull()
  })
})
