// test/routes.test.ts —— 用 node:http 起临时 server 挂载 handler，真实请求验证
import { describe, it, expect, beforeEach, beforeAll, afterAll } from 'vitest'
import { createServer, type Server } from 'node:http'
import {
  routeConfig,
  routeService,
  routeShortcut,
  routeStatus,
  routeVersion,
  type DesktopRoutes,
} from '../src/routes'
import { DEFAULT_CONFIG, type DesktopConfig } from '../src/config-store'
import type { ServiceStatus } from '../src/service-status'

describe('routeConfig', () => {
  let server: Server
  let base: string
  let current: DesktopConfig
  // 快捷方式 stub 记录调用（review Finding 2 用例：create/remove 需确认真实调用、bad/null 不调用）
  let calls: string[]
  let statusValue: { created: boolean; paths: string[] }
  let serviceValue: ServiceStatus
  let versionValue: string | null
  beforeAll(async () => {
    current = structuredClone(DEFAULT_CONFIG)
    calls = []
    statusValue = { created: false, paths: [] }
    serviceValue = { running: false }
    versionValue = '0.1.3-alpha.2'
    const routes: DesktopRoutes = {
      getConfig: () => current,
      setConfig: async (next) => {
        current = next
        return true
      },
      shortcutStatus: async () => statusValue,
      createShortcut: async () => {
        calls.push('create')
        return { ok: true }
      },
      removeShortcut: async () => {
        calls.push('remove')
        return { ok: true }
      },
      serviceStatus: async () => serviceValue,
      version: async () => versionValue,
    }
    server = createServer((req, res) => {
      const path = (req.url ?? '/').split('?')[0]
      const route =
        path === '/api/dsh-desktop/status'
          ? routeStatus(routes)
          : path === '/api/dsh-desktop/shortcut'
            ? routeShortcut(routes)
            : path === '/api/dsh-desktop/service'
              ? routeService(routes)
              : path === '/api/dsh-desktop/version'
                ? routeVersion(routes)
                : routeConfig(routes)
      route(req, res).catch(() => {
        res.writeHead(500)
        res.end()
      })
    })
    await new Promise<void>((r) => server.listen(0, '127.0.0.1', r))
    const addr = server.address() as { port: number }
    base = `http://127.0.0.1:${addr.port}`
  })
  afterAll(async () => {
    await new Promise<void>((r) => server.close(() => r()))
  })

  it('GET 返回当前配置', async () => {
    const res = await fetch(base + '/')
    const body = await res.json()
    expect(body.ok).toBe(true)
    expect(body.value.ui.promptedOnce).toBe(false)
  })
  it('PUT 更新并回显 normalized 配置', async () => {
    const res = await fetch(base + '/', {
      method: 'PUT',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ server: { autoStart: false } }),
    })
    const body = await res.json()
    expect(body.ok).toBe(true)
    expect(body.value.server.autoStart).toBe(false)
    expect(current.server.autoStart).toBe(false)
  })
  it('非法 JSON 返回 bad-request', async () => {
    const res = await fetch(base + '/', { method: 'PUT', body: '{not json' })
    const body = await res.json()
    expect(body.ok).toBe(false)
    expect(body.error.code).toBe('bad-request')
  })
  it('非 GET/PUT 返回 405', async () => {
    const res = await fetch(base + '/', { method: 'DELETE' })
    expect(res.status).toBe(405)
  })

  describe('routeStatus / routeShortcut', () => {
    beforeEach(() => {
      calls.length = 0
    })

    it('GET status 返回 {ok, created, paths}', async () => {
      statusValue = { created: true, paths: ['/fake/DSH.lnk'] }
      const res = await fetch(base + '/api/dsh-desktop/status')
      const body = await res.json()
      expect(body).toEqual({ ok: true, created: true, paths: ['/fake/DSH.lnk'] })
    })

    it('GET service 返回展开的运行中状态', async () => {
      serviceValue = { running: true, url: 'http://127.0.0.1:43987', port: 43987, source: 'shell' }
      const res = await fetch(base + '/api/dsh-desktop/service')
      const body = await res.json()
      expect(body).toEqual({
        ok: true,
        running: true,
        url: 'http://127.0.0.1:43987',
        port: 43987,
        source: 'shell',
      })
    })

    it('GET service 未启动返回 {ok, running:false}', async () => {
      serviceValue = { running: false }
      const res = await fetch(base + '/api/dsh-desktop/service')
      const body = await res.json()
      expect(body).toEqual({ ok: true, running: false })
    })

    it('service 非 GET 返回 405', async () => {
      const res = await fetch(base + '/api/dsh-desktop/service', { method: 'DELETE' })
      expect(res.status).toBe(405)
    })

    it('POST create 调用 createShortcut 并回显 result', async () => {
      const res = await fetch(base + '/api/dsh-desktop/shortcut', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ action: 'create' }),
      })
      const body = await res.json()
      expect(body).toEqual({ ok: true, result: { ok: true } })
      expect(calls).toEqual(['create'])
    })

    it('POST remove 调用 removeShortcut 并回显 result', async () => {
      const res = await fetch(base + '/api/dsh-desktop/shortcut', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ action: 'remove' }),
      })
      const body = await res.json()
      expect(body).toEqual({ ok: true, result: { ok: true } })
      expect(calls).toEqual(['remove'])
    })

    it('POST 未知 action 返回 bad-request 且不调用', async () => {
      const res = await fetch(base + '/api/dsh-desktop/shortcut', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ action: 'bad' }),
      })
      const body = await res.json()
      expect(body.ok).toBe(false)
      expect(body.error.code).toBe('bad-request')
      expect(calls).toEqual([])
    })

    it('POST 字面 null body 返回 bad-request 且不抛错（review Finding 2）', async () => {
      const res = await fetch(base + '/api/dsh-desktop/shortcut', { method: 'POST', body: 'null' })
      const body = await res.json()
      expect(body.ok).toBe(false)
      expect(body.error.code).toBe('bad-request')
      expect(calls).toEqual([])
    })

    it('POST 非法 JSON 返回 bad-request', async () => {
      const res = await fetch(base + '/api/dsh-desktop/shortcut', {
        method: 'POST',
        body: '{not json',
      })
      const body = await res.json()
      expect(body.ok).toBe(false)
      expect(body.error.code).toBe('bad-request')
    })

    it('非 POST/GET 返回 405', async () => {
      const res = await fetch(base + '/api/dsh-desktop/shortcut', { method: 'DELETE' })
      expect(res.status).toBe(405)
    })
  })

  describe('routeVersion', () => {
    it('GET version 返回 {ok, value}', async () => {
      versionValue = '0.1.3-alpha.2'
      const res = await fetch(base + '/api/dsh-desktop/version')
      const body = await res.json()
      expect(body).toEqual({ ok: true, value: '0.1.3-alpha.2' })
    })

    it('版本不可确定（null）返回 version-unavailable', async () => {
      versionValue = null
      const res = await fetch(base + '/api/dsh-desktop/version')
      const body = await res.json()
      expect(body.ok).toBe(false)
      expect(body.error.code).toBe('version-unavailable')
    })

    it('非 GET 返回 405', async () => {
      const res = await fetch(base + '/api/dsh-desktop/version', { method: 'POST' })
      expect(res.status).toBe(405)
    })
  })
})
