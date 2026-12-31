// @vitest-environment node
import { createHash } from 'node:crypto'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { FASTSH_X64_ASSET, RELEASES_API } from '../src/engine/github.js'
import { EngineManager, type EngineManagerOptions } from '../src/engine/manager.js'

const dirs: string[] = []
afterEach(() => {
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true })
})

interface Fixture {
  base: string
  packageRoot: string
  dataDir: string
  vendorDir: string
}

function createFixture(options: { bundledVersion?: string } = {}): Fixture {
  const base = mkdtempSync(path.join(os.tmpdir(), 'dsh-fastsh-engine-'))
  dirs.push(base)
  const packageRoot = path.join(base, 'pkg')
  const vendorDir = path.join(packageRoot, 'vendor', 'fastsh', 'win32-x64')
  mkdirSync(vendorDir, { recursive: true })
  const version = options.bundledVersion ?? '2.0.3'
  writeFileSync(path.join(vendorDir, 'fastsh.exe'), `bundled-${version}`)
  writeFileSync(
    path.join(vendorDir, 'VERSION.json'),
    JSON.stringify({ version, sha256: 'bundled-sha', size: 11 }),
  )
  return { base, packageRoot, dataDir: path.join(base, 'data'), vendorDir }
}

function jsonResponse(payload: unknown): Response {
  return new Response(JSON.stringify(payload), {
    status: 200,
    headers: { 'content-type': 'application/json' },
  })
}

function bytesResponse(bytes: Uint8Array): Response {
  const body = new ReadableStream<Uint8Array>({
    start(controller) {
      controller.enqueue(bytes)
      controller.close()
    },
  })
  return new Response(body, { status: 200, headers: { 'content-length': String(bytes.length) } })
}

function textResponse(text: string): Response {
  return new Response(text, { status: 200, headers: { 'content-type': 'text/plain' } })
}

function sha256(bytes: Uint8Array | string): string {
  return createHash('sha256').update(bytes).digest('hex')
}

function releasePayload(
  version: string,
  bytes: Uint8Array,
  options: { withDigest?: boolean } = {},
) {
  return {
    tag_name: `v${version}`,
    published_at: '2026-12-20T00:00:00Z',
    prerelease: false,
    draft: false,
    assets: [
      {
        name: FASTSH_X64_ASSET,
        size: bytes.length,
        digest: options.withDigest === false ? null : `sha256:${sha256(bytes)}`,
        browser_download_url: `https://dl.test/v${version}/${FASTSH_X64_ASSET}`,
      },
    ],
  }
}

interface FetchFixture {
  releases: unknown[]
  downloads: Map<string, Uint8Array>
  checksumText?: string
  calls: string[]
}

function createFetch(fixture: FetchFixture): typeof fetch {
  const impl = async (input: RequestInfo | URL): Promise<Response> => {
    const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url
    fixture.calls.push(url)
    if (url === RELEASES_API) return jsonResponse(fixture.releases)
    if (url.includes('SHA256SUMS.txt')) {
      return fixture.checksumText === undefined
        ? new Response('not found', { status: 404 })
        : textResponse(fixture.checksumText)
    }
    const bytes = fixture.downloads.get(url)
    if (bytes === undefined) return new Response('not found', { status: 404 })
    return bytesResponse(bytes)
  }
  return impl as unknown as typeof fetch
}

const bytesFor = (version: string): Uint8Array => new TextEncoder().encode(`exe-${version}`)

function createManager(fixture: Fixture, overrides: Partial<EngineManagerOptions> = {}) {
  const fetchFixture: FetchFixture = { releases: [], downloads: new Map(), calls: [] }
  const manager = new EngineManager({
    packageRoot: fixture.packageRoot,
    dataDir: fixture.dataDir,
    env: {},
    fetchImpl: createFetch(fetchFixture),
    validateBinary: vi.fn(async () => {}),
    ...overrides,
  })
  return { manager, fetchFixture }
}

describe('EngineManager resolution', () => {
  it('falls back to the bundled binary by default', async () => {
    const fixture = createFixture()
    const { manager } = createManager(fixture)
    const resolution = manager.resolveExecutable()
    expect(resolution.source).toBe('bundled')
    expect(resolution.version).toBe('2.0.3')
    expect(resolution.path).toBe(path.join(fixture.vendorDir, 'fastsh.exe'))
    const status = await manager.status()
    expect(status.bundled).toEqual({ version: '2.0.3', sha256: 'bundled-sha', available: true })
    expect(status.active).toMatchObject({ version: '2.0.3', source: 'bundled' })
  })

  it('respects priority configured > env > managed > bundled', () => {
    const fixture = createFixture()
    const configured = path.join(fixture.base, 'configured.exe')
    const envExe = path.join(fixture.base, 'env.exe')
    writeFileSync(configured, 'configured')
    writeFileSync(envExe, 'env')
    const { manager } = createManager(fixture, { env: { DSH_FASTSH_PATH: envExe } })
    expect(manager.resolveExecutable(configured)).toMatchObject({ source: 'configured' })
    expect(manager.resolveExecutable(path.join(fixture.base, 'missing.exe'))).toMatchObject({
      source: 'env',
      path: envExe,
    })
    expect(manager.resolveExecutable('')).toMatchObject({ source: 'env' })

    // 托管激活版本优先于内置
    const managedDir = path.join(fixture.dataDir, 'versions', '2.0.4')
    mkdirSync(managedDir, { recursive: true })
    const managedExe = path.join(managedDir, 'fastsh.exe')
    writeFileSync(managedExe, 'managed')
    writeFileSync(
      path.join(fixture.dataDir, 'current.json'),
      JSON.stringify({
        active: { version: '2.0.4', sha256: 'managed-sha', installedAt: 'now', source: 'github' },
        history: [],
        versions: {
          '2.0.4': {
            version: '2.0.4',
            sha256: 'managed-sha',
            installedAt: 'now',
            source: 'github',
          },
        },
      }),
    )
    const { manager: managed } = createManager(fixture)
    expect(managed.resolveExecutable('')).toMatchObject({
      source: 'managed',
      version: '2.0.4',
      path: managedExe,
    })
    expect(managed.resolveExecutable(configured)).toMatchObject({ source: 'configured' })
  })

  it('reports missing when neither bundled nor fallback exists', async () => {
    const fixture = createFixture()
    rmSync(path.join(fixture.packageRoot, 'vendor'), { recursive: true, force: true })
    const { manager } = createManager(fixture)
    expect(manager.resolveExecutable('')).toEqual({ path: undefined, source: 'missing' })
    const status = await manager.status()
    expect(status.bundled).toBeNull()
    expect(status.active.source).toBe('missing')
  })
})

describe('EngineManager checkUpdate', () => {
  it('selects the latest compatible release and caches results', async () => {
    const fixture = createFixture()
    const { manager, fetchFixture } = createManager(fixture)
    fetchFixture.releases = [
      releasePayload('2.0.4', bytesFor('2.0.4')),
      releasePayload('2.0.3', bytesFor('2.0.3')),
      releasePayload('3.0.0', bytesFor('3.0.0')),
    ]
    const status = await manager.checkUpdate()
    expect(status.latest?.version).toBe('2.0.4')
    expect(status.updateAvailable).toBe(true)
    expect(status.requiresPluginUpgrade).toBe(true)
    expect(status.latestAny).toBe('3.0.0')
    expect(status.busy).toBe(false)
    expect(status.operation).toBeNull()
    expect(fetchFixture.calls).toEqual([RELEASES_API])

    await manager.checkUpdate()
    expect(fetchFixture.calls).toEqual([RELEASES_API])
    await manager.checkUpdate({ force: true })
    expect(fetchFixture.calls).toEqual([RELEASES_API, RELEASES_API])
  })

  it('reports network failures and clears busy state', async () => {
    const fixture = createFixture()
    const { manager } = createManager(fixture, {
      fetchImpl: (async () => new Response('boom', { status: 500 })) as unknown as typeof fetch,
    })
    await expect(manager.checkUpdate()).rejects.toMatchObject({ code: 'E_NETWORK' })
    const status = await manager.status()
    expect(status.busy).toBe(false)
    expect(status.lastError).toContain('HTTP 500')
  })

  it('explains GitHub API rate limits and forwards GITHUB_TOKEN', async () => {
    const fixture = createFixture()
    let seenHeaders: Record<string, string> | undefined
    const { manager } = createManager(fixture, {
      env: { GITHUB_TOKEN: 'test-token' },
      fetchImpl: (async (_input: RequestInfo | URL, init?: RequestInit) => {
        seenHeaders = init?.headers as Record<string, string>
        return new Response('rate limited', {
          status: 403,
          headers: { 'x-ratelimit-remaining': '0' },
        })
      }) as unknown as typeof fetch,
    })
    await expect(manager.checkUpdate()).rejects.toMatchObject({
      code: 'E_NETWORK',
      message: expect.stringContaining('rate limit exceeded'),
    })
    expect(seenHeaders?.authorization).toBe('Bearer test-token')
  })

  it('rejects concurrent operations with E_BUSY', async () => {
    const fixture = createFixture()
    let resolveFetch: ((response: Response) => void) | undefined
    const pending = new Promise<Response>((resolve) => {
      resolveFetch = resolve
    })
    const { manager } = createManager(fixture, {
      fetchImpl: (async () => pending) as unknown as typeof fetch,
    })
    const first = manager.checkUpdate()
    await vi.waitFor(async () => {
      expect((await manager.status()).busy).toBe(true)
    })
    expect((await manager.status()).operation?.kind).toBe('check')
    await expect(manager.checkUpdate()).rejects.toMatchObject({ code: 'E_BUSY' })
    resolveFetch?.(jsonResponse([releasePayload('2.0.3', bytesFor('2.0.3'))]))
    const status = await first
    expect(status.busy).toBe(false)
  })
})

describe('EngineManager upgrade and rollback', () => {
  it('downloads, verifies, validates and switches to a new managed version', async () => {
    const fixture = createFixture()
    const validateBinary = vi.fn(async () => {})
    const onBeforeSwitch = vi.fn(async () => {})
    const { manager, fetchFixture } = createManager(fixture, { validateBinary, onBeforeSwitch })
    const newBytes = bytesFor('2.0.4')
    fetchFixture.releases = [
      releasePayload('2.0.4', newBytes),
      releasePayload('2.0.3', bytesFor('2.0.3')),
    ]
    fetchFixture.downloads.set(`https://dl.test/v2.0.4/${FASTSH_X64_ASSET}`, newBytes)

    const status = await manager.upgrade('2.0.4')
    expect(status.active).toMatchObject({ version: '2.0.4', source: 'managed' })
    expect(status.updateAvailable).toBe(false)
    expect(status.managed.map((entry) => entry.version)).toEqual(['2.0.4'])
    expect(status.managed[0]?.active).toBe(true)
    const installed = path.join(fixture.dataDir, 'versions', '2.0.4', 'fastsh.exe')
    expect(readFileSync(installed)).toEqual(Buffer.from(newBytes))
    expect(validateBinary).toHaveBeenCalledWith(expect.stringContaining('fastsh.exe'), '2.0.4')
    expect(onBeforeSwitch).toHaveBeenCalledTimes(1)
    expect(
      JSON.parse(readFileSync(path.join(fixture.dataDir, 'current.json'), 'utf8')).active.version,
    ).toBe('2.0.4')
    expect(manager.resolveExecutable('')).toMatchObject({ source: 'managed', version: '2.0.4' })
  })

  it('reports a write-stream open failure as E_NETWORK without an uncaught error', async () => {
    const fixture = createFixture()
    const { manager, fetchFixture } = createManager(fixture)
    const bytes = bytesFor('2.0.4')
    fetchFixture.releases = [releasePayload('2.0.4', bytes)]
    fetchFixture.downloads.set(`https://dl.test/v2.0.4/${FASTSH_X64_ASSET}`, bytes)
    const blockingDir = path.join(
      fixture.dataDir,
      'versions',
      '2.0.4',
      'fastsh.exe.download-' + process.pid,
    )
    mkdirSync(blockingDir, { recursive: true })
    await expect(manager.upgrade('2.0.4')).rejects.toMatchObject({
      code: 'E_NETWORK',
      message: expect.stringContaining('FastSH download failed'),
    })
    expect((await manager.status()).active).toMatchObject({ version: '2.0.3', source: 'bundled' })
    expect(existsSync(path.join(fixture.dataDir, 'versions', '2.0.4', 'fastsh.exe'))).toBe(false)
  })

  it('calls onBeforeSwitch before overwriting an existing managed binary', async () => {
    const fixture = createFixture()
    const bytesA = bytesFor('2.0.4')
    const bytesB = new TextEncoder().encode('exe-2.0.4-rebuilt')
    const installed = path.join(fixture.dataDir, 'versions', '2.0.4', 'fastsh.exe')
    const snapshots: string[] = []
    const onBeforeSwitch = vi.fn(async () => {
      snapshots.push(existsSync(installed) ? readFileSync(installed).toString('utf8') : 'missing')
    })
    const { manager, fetchFixture } = createManager(fixture, { onBeforeSwitch })
    fetchFixture.releases = [releasePayload('2.0.4', bytesA)]
    fetchFixture.downloads.set(`https://dl.test/v2.0.4/${FASTSH_X64_ASSET}`, bytesA)
    await manager.upgrade('2.0.4')
    await manager.use('bundled')
    onBeforeSwitch.mockClear()
    snapshots.length = 0
    fetchFixture.releases = [releasePayload('2.0.4', bytesB)]
    fetchFixture.downloads.set(`https://dl.test/v2.0.4/${FASTSH_X64_ASSET}`, bytesB)
    const status = await manager.upgrade('2.0.4')
    expect(onBeforeSwitch).toHaveBeenCalledTimes(1)
    expect(snapshots).toEqual([Buffer.from(bytesA).toString('utf8')])
    expect(readFileSync(installed)).toEqual(Buffer.from(bytesB))
    expect(status.active).toMatchObject({ version: '2.0.4', source: 'managed' })
  })

  it('uses SHA256SUMS.txt when the asset has no digest', async () => {
    const fixture = createFixture()
    const { manager, fetchFixture } = createManager(fixture)
    const bytes = bytesFor('2.0.4')
    fetchFixture.releases = [releasePayload('2.0.4', bytes, { withDigest: false })]
    fetchFixture.downloads.set(`https://dl.test/v2.0.4/${FASTSH_X64_ASSET}`, bytes)
    fetchFixture.checksumText = `${sha256(bytes)}  ${FASTSH_X64_ASSET}\n`
    const status = await manager.upgrade('2.0.4')
    expect(status.active.version).toBe('2.0.4')
    expect(fetchFixture.calls.some((url) => url.includes('SHA256SUMS.txt'))).toBe(true)
  })

  it('rejects a checksum mismatch and keeps the previous engine', async () => {
    const fixture = createFixture()
    const validateBinary = vi.fn(async () => {})
    const { manager, fetchFixture } = createManager(fixture, { validateBinary })
    const bytes = bytesFor('2.0.4')
    fetchFixture.releases = [releasePayload('2.0.4', bytes)]
    fetchFixture.downloads.set(`https://dl.test/v2.0.4/${FASTSH_X64_ASSET}`, bytesFor('tampered'))
    await expect(manager.upgrade('2.0.4')).rejects.toMatchObject({ code: 'E_VERIFY_FAILED' })
    expect(validateBinary).not.toHaveBeenCalled()
    const status = await manager.status()
    expect(status.active).toMatchObject({ version: '2.0.3', source: 'bundled' })
    expect(status.lastError).toContain('SHA-256 mismatch')
    expect(existsSync(path.join(fixture.dataDir, 'versions', '2.0.4', 'fastsh.exe'))).toBe(false)
  })

  it('rejects a binary that fails validation and keeps the previous engine', async () => {
    const fixture = createFixture()
    const { manager, fetchFixture } = createManager(fixture, {
      validateBinary: vi.fn(async () => {
        throw new Error('smoke failed')
      }),
    })
    const bytes = bytesFor('2.0.4')
    fetchFixture.releases = [releasePayload('2.0.4', bytes)]
    fetchFixture.downloads.set(`https://dl.test/v2.0.4/${FASTSH_X64_ASSET}`, bytes)
    await expect(manager.upgrade('2.0.4')).rejects.toMatchObject({ code: 'E_VERIFY_FAILED' })
    const status = await manager.status()
    expect(status.active.source).toBe('bundled')
    expect(status.lastError).toContain('smoke failed')
  })

  it('refuses versions outside the compatible range', async () => {
    const fixture = createFixture()
    const { manager, fetchFixture } = createManager(fixture)
    fetchFixture.releases = [
      releasePayload('2.0.4', bytesFor('2.0.4')),
      releasePayload('3.0.0', bytesFor('3.0.0')),
    ]
    await expect(manager.upgrade('3.0.0')).rejects.toMatchObject({
      code: 'E_UNSUPPORTED_VERSION',
      message: expect.stringContaining('newer dsh-fastsh plugin'),
    })
    await expect(manager.upgrade('../evil')).rejects.toMatchObject({ code: 'E_INVALID_ARGS' })
    expect((await manager.status()).active.source).toBe('bundled')
  })

  it('does not re-download when upgrading to the active bundled version', async () => {
    const fixture = createFixture()
    const validateBinary = vi.fn(async () => {})
    const { manager, fetchFixture } = createManager(fixture, { validateBinary })
    fetchFixture.releases = [releasePayload('2.0.3', bytesFor('2.0.3'))]
    const status = await manager.upgrade('2.0.3')
    expect(status.active.source).toBe('bundled')
    expect(validateBinary).not.toHaveBeenCalled()
  })

  it('supports rollback to the previous version and restoring the bundled binary', async () => {
    const fixture = createFixture()
    const onBeforeSwitch = vi.fn(async () => {})
    const { manager, fetchFixture } = createManager(fixture, { onBeforeSwitch })
    const bytes = bytesFor('2.0.4')
    fetchFixture.releases = [
      releasePayload('2.0.4', bytes),
      releasePayload('2.0.3', bytesFor('2.0.3')),
    ]
    fetchFixture.downloads.set(`https://dl.test/v2.0.4/${FASTSH_X64_ASSET}`, bytes)
    await manager.upgrade('2.0.4')
    const restored = await manager.use('bundled')
    expect(restored.active).toMatchObject({ version: '2.0.3', source: 'bundled' })
    expect(restored.history).toEqual(['2.0.4'])
    expect(restored.managed.find((entry) => entry.version === '2.0.4')?.previous).toBe(true)
    expect(onBeforeSwitch).toHaveBeenCalledTimes(2)

    const rolledBack = await manager.use('previous')
    expect(rolledBack.active).toMatchObject({ version: '2.0.4', source: 'managed' })
    expect(rolledBack.history).toEqual([])
  })

  it('reports E_NOT_INSTALLED when no previous version exists', async () => {
    const fixture = createFixture()
    const { manager } = createManager(fixture)
    await expect(manager.use('previous')).rejects.toMatchObject({ code: 'E_NOT_INSTALLED' })
    await expect(manager.use('2.0.4')).rejects.toMatchObject({ code: 'E_NOT_INSTALLED' })
    await expect(manager.use('')).rejects.toMatchObject({ code: 'E_INVALID_ARGS' })
  })
})
