// @vitest-environment jsdom
import { describe, expect, it } from 'vitest'
import { createRoot } from 'react-dom/client'
import { flushSync } from 'react-dom'
import { SyncSection } from '../src/client/SyncSection.js'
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

function render(node: React.ReactElement): HTMLElement {
  const host = document.createElement('div')
  document.body.appendChild(host)
  const root = createRoot(host)
  flushSync(() => root.render(node))
  return host
}

describe('SyncSection', () => {
  it('未登录 → 显示登录按钮与 client_id 引导', async () => {
    const host = render(<SyncSection close={() => {}} api={api()} t={t} />)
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
    const host = render(<SyncSection close={() => {}} api={api({ status })} t={t} />)
    await new Promise((resolve) => setTimeout(resolve, 50))
    flushSync(() => {})
    expect(host.textContent).toContain('同步冲突')
    expect(host.textContent).toContain('用本地覆盖云端')
    expect(host.textContent).toContain('用云端覆盖本地')
    expect(host.textContent).toContain('tester')
  })
  it('命名空间未就绪（status 为 null）→ 仍渲染（页面自管就绪）', async () => {
    const host = render(<SyncSection close={() => {}} api={api()} t={t} />)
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
    const host = render(<SyncSection close={() => {}} api={api({ status, getConfig })} t={t} />)
    await new Promise((resolve) => setTimeout(resolve, 50))
    flushSync(() => {})
    const clearBtn = Array.from(host.querySelectorAll('button')).find(
      (b) => b.textContent === '清除口令',
    )
    expect(clearBtn).toBeDefined()
    clearBtn!.click()
    flushSync(() => {})
    expect(host.textContent).toContain('云端当前为加密备份')
    expect(host.textContent).toContain('转换为明文')
  })
})
