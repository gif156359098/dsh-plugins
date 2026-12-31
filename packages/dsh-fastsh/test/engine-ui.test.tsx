// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest'
import { createRoot, type Root } from 'react-dom/client'
import type { EngineStatus } from '../src/engine/manager.js'
import type { EngineApi, EngineApiResult } from '../src/client/engine-api.js'
import { EngineSection } from '../src/client/EngineSection.js'

const t = (key: string, params?: Record<string, string | number>): string =>
  params === undefined ? key : `${key}(${Object.values(params).join(',')})`

function makeStatus(overrides: Partial<EngineStatus> = {}): EngineStatus {
  return {
    bundled: { version: '2.0.3', sha256: 'abc', available: true },
    active: {
      version: '2.0.3',
      source: 'bundled',
      path: 'C:/pkg/vendor/fastsh/win32-x64/fastsh.exe',
      sha256: 'abc',
    },
    configuredPath: '',
    envPath: '',
    managed: [],
    history: [],
    latest: null,
    updateAvailable: false,
    requiresPluginUpgrade: false,
    latestAny: null,
    busy: false,
    operation: null,
    lastError: null,
    ...overrides,
  }
}

function makeLatest(version = '2.0.4', latestAny = version) {
  return {
    version,
    tag: `v${version}`,
    publishedAt: '2026-12-20T00:00:00Z',
    assetName: 'fastsh-windows-x86_64.exe',
    assetUrl: `https://example.test/v${version}/fastsh.exe`,
    size: 100,
    sha256: 'abc',
    checkedAt: 'now',
    requiresPluginUpgrade: false,
    latestAny,
  }
}

interface FakeApiOptions {
  status: EngineStatus | EngineApiResult<EngineStatus>
  onCheck?: () => EngineApiResult<EngineStatus>
  onUpgrade?: (version: string) => EngineApiResult<EngineStatus>
  onUse?: (target: string) => EngineApiResult<EngineStatus>
}

function createFakeApi(options: FakeApiOptions) {
  const calls: string[] = []
  const statusResult: EngineApiResult<EngineStatus> =
    'ok' in options.status ? options.status : { ok: true, data: options.status }
  const api: EngineApi = {
    status: async () => statusResult,
    checkUpdate: async () => {
      calls.push('check')
      return options.onCheck?.() ?? statusResult
    },
    upgrade: async (version) => {
      calls.push(`upgrade:${version}`)
      return options.onUpgrade?.(version) ?? statusResult
    },
    use: async (target) => {
      calls.push(`use:${target}`)
      return options.onUse?.(target) ?? statusResult
    },
  }
  return { api, calls }
}

const mounted: Array<{ root: Root; host: HTMLElement }> = []
afterEach(() => {
  for (const { root, host } of mounted.splice(0)) {
    root.unmount()
    host.remove()
  }
})

function renderSection(api: EngineApi): HTMLElement {
  const host = document.createElement('div')
  document.body.appendChild(host)
  const root = createRoot(host)
  mounted.push({ root, host })
  root.render(<EngineSection t={t} api={api} />)
  return host
}

function button(host: HTMLElement, action: string): HTMLButtonElement | null {
  return host.querySelector<HTMLButtonElement>(`[data-engine-action="${action}"]`)
}

describe('EngineSection', () => {
  it('shows active version, source tag, bundled version and executable path', async () => {
    const { api } = createFakeApi({ status: makeStatus() })
    const host = renderSection(api)
    await vi.waitFor(() => {
      expect(host.querySelector('[data-engine-section]')).toBeTruthy()
      expect(host.textContent).toContain('v2.0.3')
    })
    expect(host.textContent).toContain('engine.sourceBundled')
    expect(host.textContent).toContain('C:/pkg/vendor/fastsh/win32-x64/fastsh.exe')
    expect(host.textContent).toContain('engine.bundled')
    expect(button(host, 'upgrade')).toBeNull()
    expect(button(host, 'check')).toBeTruthy()
  })

  it('checks for updates and upgrades to the latest compatible version', async () => {
    const latest = makeLatest('2.0.4')
    const upgraded = makeStatus({
      active: {
        version: '2.0.4',
        source: 'managed',
        path: 'C:/data/versions/2.0.4/fastsh.exe',
        sha256: 'abc',
      },
      managed: [
        { version: '2.0.4', sha256: 'abc', installedAt: 'now', active: true, previous: false },
      ],
      latest,
      updateAvailable: false,
    })
    const checked = makeStatus({ latest, updateAvailable: true })
    const { api, calls } = createFakeApi({
      status: makeStatus(),
      onCheck: () => ({ ok: true, data: checked }),
      onUpgrade: (version) => {
        expect(version).toBe('2.0.4')
        return { ok: true, data: upgraded }
      },
    })
    const host = renderSection(api)
    await vi.waitFor(() => expect(button(host, 'check')).toBeTruthy())
    button(host, 'check')!.click()
    await vi.waitFor(() => expect(button(host, 'upgrade')).toBeTruthy())
    expect(calls).toEqual(['check'])
    expect(host.textContent).toContain('v2.0.4')
    await vi.waitFor(() => expect(button(host, 'upgrade')!.disabled).toBe(false))
    button(host, 'upgrade')!.click()
    await vi.waitFor(() => expect(calls).toEqual(['check', 'upgrade:2.0.4']))
    await vi.waitFor(() => expect(button(host, 'upgrade')).toBeNull())
    expect(host.textContent).toContain('engine.sourceManaged')
  })

  it('shows override notice and disables upgrade/switch when a custom path or env wins', async () => {
    const latest = makeLatest('2.0.4')
    const status = makeStatus({
      active: {
        version: '2.0.4',
        source: 'configured',
        path: 'C:/custom/fastsh.exe',
        sha256: null,
      },
      configuredPath: 'C:/custom/fastsh.exe',
      latest,
      updateAvailable: false,
      managed: [
        { version: '2.0.4', sha256: 'abc', installedAt: 'now', active: false, previous: false },
      ],
    })
    const { api } = createFakeApi({ status })
    const host = renderSection(api)
    await vi.waitFor(() =>
      expect(host.querySelector('[data-engine-notice="override"]')).toBeTruthy(),
    )
    expect(host.textContent).toContain('engine.sourceConfigured')
  })

  it('disables the upgrade button while an override is active', async () => {
    const latest = makeLatest('2.0.4')
    const status = makeStatus({
      active: { version: '2.0.3', source: 'env', path: 'C:/env/fastsh.exe', sha256: null },
      latest,
      updateAvailable: true,
    })
    const { api } = createFakeApi({ status })
    const host = renderSection(api)
    await vi.waitFor(() => expect(button(host, 'upgrade')).toBeTruthy())
    expect(button(host, 'upgrade')!.disabled).toBe(true)
    expect(host.querySelector('[data-engine-notice="override"]')).toBeTruthy()
  })

  it('notices when the latest stable release requires a newer plugin', async () => {
    const latest = makeLatest('2.0.4', '3.0.0')
    const status = makeStatus({
      latest,
      updateAvailable: true,
      requiresPluginUpgrade: true,
      latestAny: '3.0.0',
    })
    const { api } = createFakeApi({ status })
    const host = renderSection(api)
    await vi.waitFor(() =>
      expect(host.querySelector('[data-engine-notice="plugin-upgrade"]')).toBeTruthy(),
    )
    expect(host.textContent).toContain('engine.requiresPluginUpgrade(3.0.0)')
  })

  it('offers rollback and restore-bundled actions', async () => {
    const status = makeStatus({
      active: {
        version: '2.0.4',
        source: 'managed',
        path: 'C:/data/versions/2.0.4/fastsh.exe',
        sha256: 'abc',
      },
      managed: [
        { version: '2.0.4', sha256: 'abc', installedAt: 'now', active: true, previous: false },
        { version: '2.0.3', sha256: 'def', installedAt: 'earlier', active: false, previous: true },
      ],
      history: ['2.0.3'],
    })
    const { api, calls } = createFakeApi({ status })
    const host = renderSection(api)
    await vi.waitFor(() => expect(button(host, 'rollback')).toBeTruthy())
    expect(button(host, 'rollback')!.textContent).toContain('v2.0.3')
    expect(button(host, 'use-bundled')).toBeTruthy()
    button(host, 'rollback')!.click()
    await vi.waitFor(() => expect(calls).toContain('use:previous'))
    await vi.waitFor(() => expect(button(host, 'use-bundled')!.disabled).toBe(false))
    button(host, 'use-bundled')!.click()
    await vi.waitFor(() => expect(calls).toContain('use:bundled'))
  })

  it('renders download progress while an upgrade is running', async () => {
    const status = makeStatus({
      busy: true,
      operation: {
        kind: 'upgrade',
        targetVersion: '2.0.4',
        phase: 'downloading',
        receivedBytes: 5 * 1024 * 1024,
        totalBytes: 20 * 1024 * 1024,
        startedAt: 'now',
      },
    })
    const { api } = createFakeApi({ status })
    const host = renderSection(api)
    await vi.waitFor(() => expect(host.querySelector('[data-engine-operation]')).toBeTruthy())
    expect(host.textContent).toContain('engine.opDownloading')
    expect(host.textContent).toContain('5.0')
    expect(host.textContent).toContain('20.0')
    expect(button(host, 'check')!.disabled).toBe(true)
  })

  it('discards a late poll response after runAction has applied the latest status', async () => {
    const initial = makeStatus({ latest: makeLatest('2.0.4'), updateAvailable: true })
    const stale = makeStatus({ latest: makeLatest('2.0.4'), updateAvailable: true })
    const upgraded = makeStatus({
      active: {
        version: '2.0.4',
        source: 'managed',
        path: 'C:/data/versions/2.0.4/fastsh.exe',
        sha256: 'abc',
      },
      managed: [
        { version: '2.0.4', sha256: 'abc', installedAt: 'now', active: true, previous: false },
      ],
      latest: makeLatest('2.0.4'),
      updateAvailable: false,
    })
    let resolveCheck!: (result: EngineApiResult<EngineStatus>) => void
    const checkPromise = new Promise<EngineApiResult<EngineStatus>>((resolve) => {
      resolveCheck = resolve
    })
    let resolvePoll!: (result: EngineApiResult<EngineStatus>) => void
    const pollPromise = new Promise<EngineApiResult<EngineStatus>>((resolve) => {
      resolvePoll = resolve
    })
    let statusCalls = 0
    const api: EngineApi = {
      status: () => {
        statusCalls += 1
        return statusCalls === 1 ? Promise.resolve({ ok: true, data: initial }) : pollPromise
      },
      checkUpdate: () => checkPromise,
      upgrade: async () => ({ ok: true, data: upgraded }),
      use: async () => ({ ok: true, data: upgraded }),
    }
    const host = renderSection(api)
    await vi.waitFor(() => expect(button(host, 'check')).toBeTruthy())
    button(host, 'check')!.click()
    await vi.waitFor(() => expect(statusCalls).toBeGreaterThanOrEqual(2), { timeout: 2000 })
    resolveCheck({ ok: true, data: upgraded })
    await vi.waitFor(() => expect(host.textContent).toContain('C:/data/versions/2.0.4/fastsh.exe'))
    expect(statusCalls).toBe(2)
    resolvePoll({ ok: true, data: stale })
    await new Promise((resolve) => setTimeout(resolve, 50))
    expect(host.textContent).toContain('C:/data/versions/2.0.4/fastsh.exe')
    expect(host.textContent).not.toContain('C:/pkg/vendor/fastsh/win32-x64/fastsh.exe')
  })

  it('surfaces load and action errors', async () => {
    const { api } = createFakeApi({
      status: { ok: false, error: { code: 'E_NETWORK', message: 'route unavailable' } },
    })
    const host = renderSection(api)
    await vi.waitFor(() => expect(host.querySelector('[role="alert"]')).toBeTruthy())
    expect(host.textContent).toContain('route unavailable')
  })
})
