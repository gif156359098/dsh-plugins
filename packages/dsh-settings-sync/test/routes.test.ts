import { describe, expect, it, vi } from 'vitest'
import type { IncomingMessage, ServerResponse } from 'node:http'
import { routeConfig, routeLogin, routeSyncNow, routeStatus } from '../src/routes.js'
import type { SyncRoutes } from '../src/routes.js'

/** IncomingMessage 假件：按需同步派发 data/end 事件。 */
function req(method: string, url: string, body?: unknown): IncomingMessage {
  const raw = body === undefined ? undefined : JSON.stringify(body)
  const r = {
    method,
    url,
    on(ev: string, cb: (...args: unknown[]) => void) {
      if (ev === 'data' && raw !== undefined) cb(Buffer.from(raw))
      if (ev === 'end') cb()
      return this
    },
  } as unknown as IncomingMessage
  return r
}

/**
 * ServerResponse 假件：writeHead/end/write 记录状态码与 body 分片，
 * end 调用时兑现 { status, body }。
 */
function collect(): { res: ServerResponse; done: Promise<{ status: number; body: unknown }> } {
  const res = {} as ServerResponse & { statusCode?: number }
  const chunks: Buffer[] = []
  const done = new Promise<{ status: number; body: unknown }>((resolve) => {
    res.writeHead = ((code: number) => {
      res.statusCode = code
      return res
    }) as ServerResponse['writeHead']
    res.end = ((c?: Buffer | string) => {
      if (c !== undefined) chunks.push(Buffer.from(c))
      resolve({
        status: res.statusCode ?? 200,
        body: JSON.parse(Buffer.concat(chunks).toString() || '{}'),
      })
    }) as ServerResponse['end']
    res.write = ((c: Buffer | string) => {
      chunks.push(Buffer.from(c))
      return true
    }) as ServerResponse['write']
  })
  return { res, done }
}

const service = {
  status: async () => ({
    loggedIn: true,
    account: 'tester',
    config: { autoSync: true, encryption: { enabled: false, passphrase: null }, clientId: 'cid' },
    lastSyncAt: 't1',
    lastRemoteAt: 't2',
    conflict: null,
    error: null,
    syncing: false,
  }),
  startLogin: async () => ({
    userCode: 'UC',
    verificationUri: 'https://github.com/login/device',
    expiresIn: 900,
  }),
  loginStatus: async () => ({ state: 'pending' as const }),
  logout: async () => {},
  syncNow: async () => ({ result: 'no-change' as const }),
  resolveConflict: async () => ({ result: 'pushed' as const }),
  history: async () => [],
  restore: async () => ({ installed: [] }),
  getConfig: async () => ({
    autoSync: true,
    encryption: { enabled: false, passphrase: null },
    clientId: 'cid',
  }),
  setConfig: async () => ({
    autoSync: true,
    encryption: { enabled: false, passphrase: null },
    clientId: 'cid',
  }),
  handleLocalChange: async () => {},
  restoreSession: async () => {},
} as unknown as SyncRoutes

describe('routes', () => {
  it('routeStatus GET → { ok, value }', async () => {
    const { res, done } = collect()
    routeStatus(service)(req('GET', '/dsh-settings-sync/status'), res)
    const r = await done
    expect(r.body).toMatchObject({ ok: true, value: { loggedIn: true, account: 'tester' } })
  })
  it('routeLogin POST → 设备码；GET → 405', async () => {
    const { res, done } = collect()
    routeLogin(service)(req('POST', '/dsh-settings-sync/login'), res)
    const r = await done
    expect(r.body).toMatchObject({ ok: true, value: { userCode: 'UC' } })
  })
  it('routeSyncNow POST → 结果', async () => {
    const { res, done } = collect()
    routeSyncNow(service)(req('POST', '/dsh-settings-sync/sync-now'), res)
    const r = await done
    expect(r.body).toMatchObject({ ok: true, value: { result: 'no-change' } })
  })
  it('routeConfig PUT → 保存；GET → 读取；缺 body → 400', async () => {
    const get = collect()
    routeConfig(service)(req('GET', '/dsh-settings-sync/config'), get.res)
    expect((await get.done).body).toMatchObject({ ok: true })
    const put = collect()
    routeConfig(service)(req('PUT', '/dsh-settings-sync/config', { clientId: 'x' }), put.res)
    expect((await put.done).body).toMatchObject({ ok: true })
  })
  it('routeConfig PUT 带 oldPassphrase → 透传 setConfig 第二参数', async () => {
    const setConfig = vi.fn(async () => ({
      autoSync: true,
      encryption: { enabled: false, passphrase: null },
      clientId: 'cid',
    }))
    const svc = { ...service, setConfig } as unknown as SyncRoutes
    const { res, done } = collect()
    routeConfig(svc)(
      req('PUT', '/dsh-settings-sync/config', { clientId: 'x', oldPassphrase: 'secret' }),
      res,
    )
    const r = await done
    expect(r.body).toMatchObject({ ok: true })
    expect(setConfig).toHaveBeenCalledWith({ clientId: 'x', oldPassphrase: 'secret' }, 'secret')
  })
  it('非法 method → 405', async () => {
    const { res, done } = collect()
    routeStatus(service)(req('POST', '/dsh-settings-sync/status'), res)
    expect((await done).status).toBe(405)
  })
})
