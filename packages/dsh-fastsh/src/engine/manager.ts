import { createHash } from 'node:crypto'
import {
  createWriteStream,
  existsSync,
  mkdirSync,
  readdirSync,
  renameSync,
  rmSync,
  statSync,
} from 'node:fs'
import { mkdir } from 'node:fs/promises'
import { dirname, join, resolve } from 'node:path'
import {
  parseFastshVersion,
  probeFastshVersion,
  resolveFastshExecutable,
} from '../fastsh/resolve.js'
import { EngineError } from './errors.js'
import {
  FASTSH_REPO,
  RELEASES_API,
  parseChecksumFile,
  parseReleases,
  selectLatestCompatible,
  type CompatibleRelease,
} from './github.js'
import { bundledFastshInfo, engineDataDir, type BundledFastshInfo } from './paths.js'
import {
  compareVersionStrings,
  formatSemver,
  isCompatibleVersionString,
  isManagedVersionName,
} from './semver.js'
import { readEngineState, writeEngineStateAtomic, type EngineState } from './state.js'
import { validateFastshBinary } from './validate.js'

export type EngineSource =
  'configured' | 'env' | 'managed' | 'bundled' | 'path' | 'localappdata' | 'missing'

export interface EngineResolution {
  path: string | undefined
  source: EngineSource
  version?: string
  sha256?: string
}

export interface EngineActiveStatus {
  version: string | null
  source: EngineSource
  path: string | null
  sha256: string | null
}

export interface EngineManagedEntry {
  version: string
  sha256: string
  installedAt: string
  active: boolean
  previous: boolean
}

export interface EngineOperation {
  kind: 'check' | 'upgrade' | 'use'
  targetVersion?: string
  phase: 'checking' | 'downloading' | 'verifying' | 'switching' | 'done'
  receivedBytes?: number
  totalBytes?: number
  startedAt: string
}

export interface EngineLatest {
  version: string
  tag: string
  publishedAt: string
  assetName: string
  assetUrl: string
  size: number
  sha256: string | null
  checkedAt: string
  requiresPluginUpgrade: boolean
  latestAny: string | null
}

export interface EngineStatus {
  bundled: { version: string; sha256: string; available: boolean } | null
  active: EngineActiveStatus
  configuredPath: string
  envPath: string
  managed: EngineManagedEntry[]
  history: string[]
  latest: EngineLatest | null
  updateAvailable: boolean
  requiresPluginUpgrade: boolean
  latestAny: string | null
  busy: boolean
  operation: EngineOperation | null
  lastError: string | null
}

export interface EngineManagerOptions {
  getConfiguredPath?: () => string
  env?: NodeJS.ProcessEnv
  packageRoot?: string
  dataDir?: string
  fetchImpl?: typeof fetch
  now?: () => string
  cacheTtlMs?: number
  onBeforeSwitch?: () => Promise<void>
  validateBinary?: (exePath: string, expectedVersion: string) => Promise<void>
}

interface ReleaseCache {
  at: number
  latest: EngineLatest | null
  requiresPluginUpgrade: boolean
  latestStableAny: string | null
  compatible: CompatibleRelease[]
}

const MAX_DOWNLOAD_BYTES = 64 * 1024 * 1024
const DEFAULT_CACHE_TTL_MS = 10 * 60 * 1000
const DOWNLOAD_TIMEOUT_MS = 5 * 60 * 1000
const CHECK_TIMEOUT_MS = 20 * 1000

function isFile(file: string): boolean {
  try {
    return existsSync(file) && statSync(file).isFile()
  } catch {
    return false
  }
}

/**
 * FastSH 引擎版本管理：解析优先级（配置路径 → DSH_FASTSH_PATH → 托管激活版本 → 内置 → PATH 兜底）、
 * GitHub 兼容版本检查、下载+SHA-256 校验+冒烟自检、原子切换与回退。
 */
export class EngineManager {
  private readonly options: EngineManagerOptions
  private readonly env: NodeJS.ProcessEnv
  private readonly fetchImpl: typeof fetch
  private readonly now: () => string
  private readonly cacheTtlMs: number
  private cache: ReleaseCache | undefined
  private readonly versionByPath = new Map<string, string>()
  private busy = false
  private operation: EngineOperation | null = null
  private lastError: string | null = null

  constructor(options: EngineManagerOptions = {}) {
    this.options = options
    this.env = options.env ?? process.env
    this.fetchImpl = options.fetchImpl ?? ((input, init) => fetch(input, init))
    this.now = options.now ?? (() => new Date().toISOString())
    this.cacheTtlMs = options.cacheTtlMs ?? DEFAULT_CACHE_TTL_MS
  }

  private get dataDir(): string {
    return this.options.dataDir ?? engineDataDir(this.env)
  }

  private get versionsDir(): string {
    return join(this.dataDir, 'versions')
  }

  private get currentJsonPath(): string {
    return join(this.dataDir, 'current.json')
  }

  bundled(): BundledFastshInfo | undefined {
    return bundledFastshInfo(this.options.packageRoot)
  }

  private loadState(): EngineState {
    return readEngineState(this.currentJsonPath)
  }

  private managedExePath(version: string): string {
    if (!isManagedVersionName(version)) {
      throw new EngineError('E_INVALID_ARGS', `invalid FastSH version: ${version}`)
    }
    return join(this.versionsDir, version, 'fastsh.exe')
  }

  /** 解析当前应使用的 fastsh.exe（不探测版本）。 */
  resolveExecutable(configuredPath?: string): EngineResolution {
    const configured = (configuredPath ?? this.options.getConfiguredPath?.() ?? '').trim()
    if (configured !== '' && isFile(configured)) {
      return { path: resolve(configured), source: 'configured' }
    }
    const envPath = (this.env.DSH_FASTSH_PATH ?? '').trim()
    if (envPath !== '' && isFile(envPath)) {
      return { path: resolve(envPath), source: 'env' }
    }
    const state = this.loadState()
    if (state.active !== null) {
      try {
        const exe = this.managedExePath(state.active.version)
        if (isFile(exe)) {
          return {
            path: exe,
            source: 'managed',
            version: state.active.version,
            sha256: state.active.sha256,
          }
        }
      } catch {
        // 状态里的版本名非法时忽略，继续回落
      }
    }
    const bundled = this.bundled()
    if (bundled !== undefined) {
      return {
        path: bundled.exePath,
        source: 'bundled',
        version: bundled.version,
        sha256: bundled.sha256,
      }
    }
    const fallback = resolveFastshExecutable('', { ...this.env, DSH_FASTSH_PATH: '' })
    if (fallback !== undefined) {
      const localAppData = this.env.LOCALAPPDATA
      const localExe =
        localAppData !== undefined && localAppData !== ''
          ? join(localAppData, 'fastsh', 'fastsh.exe').toLowerCase()
          : ''
      const source: EngineSource =
        localExe !== '' && fallback.toLowerCase() === localExe ? 'localappdata' : 'path'
      return { path: fallback, source }
    }
    return { path: undefined, source: 'missing' }
  }

  private async probeVersionCached(exePath: string): Promise<string | undefined> {
    const cached = this.versionByPath.get(exePath)
    if (cached !== undefined) return cached
    try {
      const output = await probeFastshVersion(exePath)
      const parsed = parseFastshVersion(output)
      if (parsed === undefined) return undefined
      const version = formatSemver(parsed)
      this.versionByPath.set(exePath, version)
      return version
    } catch {
      return undefined
    }
  }

  async status(): Promise<EngineStatus> {
    const state = this.loadState()
    const configuredPath = this.options.getConfiguredPath?.() ?? ''
    const resolution = this.resolveExecutable(configuredPath)
    let activeVersion = resolution.version ?? null
    let activeSha = resolution.sha256 ?? null
    if (
      resolution.path !== undefined &&
      resolution.source !== 'managed' &&
      resolution.source !== 'bundled'
    ) {
      activeVersion = (await this.probeVersionCached(resolution.path)) ?? null
      activeSha = null
    }
    const bundled = this.bundled()
    const managed: EngineManagedEntry[] = []
    for (const record of Object.values(state.versions)) {
      if (!isManagedVersionName(record.version)) continue
      let exists = false
      try {
        exists = isFile(this.managedExePath(record.version))
      } catch {
        exists = false
      }
      if (!exists) continue
      managed.push({
        version: record.version,
        sha256: record.sha256,
        installedAt: record.installedAt,
        active: state.active?.version === record.version,
        previous: state.history.includes(record.version),
      })
    }
    managed.sort((a, b) => compareVersionStrings(b.version, a.version) ?? 0)
    const latest = this.cache?.latest ?? null
    const updateAvailable =
      latest !== null &&
      activeVersion !== null &&
      (compareVersionStrings(latest.version, activeVersion) ?? 0) > 0
    return {
      bundled:
        bundled === undefined
          ? null
          : { version: bundled.version, sha256: bundled.sha256, available: true },
      active: {
        version: activeVersion,
        source: resolution.source,
        path: resolution.path ?? null,
        sha256: activeSha,
      },
      configuredPath,
      envPath: (this.env.DSH_FASTSH_PATH ?? '').trim(),
      managed,
      history: state.history,
      latest,
      updateAvailable,
      requiresPluginUpgrade: this.cache?.requiresPluginUpgrade ?? false,
      latestAny: this.cache?.latestStableAny ?? null,
      busy: this.busy,
      operation: this.operation,
      lastError: this.lastError,
    }
  }

  private async withLock<T>(
    kind: EngineOperation['kind'],
    targetVersion: string | undefined,
    fn: () => Promise<T>,
  ): Promise<T> {
    if (this.busy)
      throw new EngineError('E_BUSY', 'another FastSH engine operation is already running')
    this.busy = true
    this.operation = {
      kind,
      ...(targetVersion !== undefined ? { targetVersion } : {}),
      phase: kind === 'check' ? 'checking' : 'downloading',
      startedAt: this.now(),
    }
    this.lastError = null
    try {
      return await fn()
    } catch (error) {
      this.lastError = error instanceof Error ? error.message : String(error)
      throw error
    } finally {
      this.busy = false
      this.operation = null
    }
  }

  private async loadReleases(force: boolean): Promise<ReleaseCache> {
    const nowMs = Date.now()
    if (!force && this.cache !== undefined && nowMs - this.cache.at < this.cacheTtlMs) {
      return this.cache
    }
    let payload: unknown
    try {
      const token = (this.env.GITHUB_TOKEN ?? '').trim()
      const response = await this.fetchImpl(RELEASES_API, {
        headers: {
          accept: 'application/vnd.github+json',
          'user-agent': 'dsh-fastsh',
          ...(token !== '' ? { authorization: `Bearer ${token}` } : {}),
        },
        signal: AbortSignal.timeout(CHECK_TIMEOUT_MS),
      })
      if (!response.ok) {
        const limited =
          (response.status === 403 || response.status === 429) &&
          response.headers.get('x-ratelimit-remaining') === '0'
        throw new EngineError(
          'E_NETWORK',
          limited
            ? `GitHub API rate limit exceeded (HTTP ${response.status}); try again later or set GITHUB_TOKEN`
            : `GitHub releases request failed: HTTP ${response.status}`,
        )
      }
      payload = await response.json()
    } catch (error) {
      if (error instanceof EngineError) throw error
      throw new EngineError(
        'E_NETWORK',
        `failed to check GitHub releases: ${error instanceof Error ? error.message : String(error)}`,
      )
    }
    const releases = parseReleases(payload)
    const selection = selectLatestCompatible(releases)
    if (selection.latestStableAny === null) {
      throw new EngineError('E_NO_RELEASE', 'no FastSH release was found on GitHub')
    }
    const latest: EngineLatest | null =
      selection.latestCompatible === null
        ? null
        : {
            version: selection.latestCompatible.version,
            tag: selection.latestCompatible.tag,
            publishedAt: selection.latestCompatible.publishedAt,
            assetName: selection.latestCompatible.assetName,
            assetUrl: selection.latestCompatible.assetUrl,
            size: selection.latestCompatible.size,
            sha256: selection.latestCompatible.sha256,
            checkedAt: this.now(),
            requiresPluginUpgrade: selection.requiresPluginUpgrade,
            latestAny: selection.latestStableAny,
          }
    this.cache = {
      at: nowMs,
      latest,
      requiresPluginUpgrade: selection.requiresPluginUpgrade,
      latestStableAny: selection.latestStableAny,
      compatible: selection.compatibleReleases,
    }
    return this.cache
  }

  /** 检查 GitHub 上兼容范围内的最新稳定版（结果缓存约 10 分钟）。 */
  async checkUpdate(options: { force?: boolean } = {}): Promise<EngineStatus> {
    await this.withLock('check', undefined, async () => {
      await this.loadReleases(options.force === true)
    })
    return this.status()
  }

  private async resolveChecksum(target: CompatibleRelease): Promise<string> {
    const url = `https://github.com/${FASTSH_REPO}/releases/download/${target.tag}/SHA256SUMS.txt`
    try {
      const response = await this.fetchImpl(url, {
        redirect: 'follow',
        headers: { 'user-agent': 'dsh-fastsh' },
        signal: AbortSignal.timeout(CHECK_TIMEOUT_MS),
      })
      if (!response.ok) throw new Error(`HTTP ${response.status}`)
      const sha = parseChecksumFile(await response.text(), target.assetName)
      if (sha === null) throw new Error(`no checksum entry for ${target.assetName}`)
      return sha
    } catch (error) {
      throw new EngineError(
        'E_VERIFY_FAILED',
        `unable to obtain SHA256SUMS.txt checksum: ${error instanceof Error ? error.message : String(error)}`,
      )
    }
  }

  private async downloadToFile(
    url: string,
    dest: string,
    options: {
      expectedSha: string
      expectedSize: number
      onProgress?: (received: number, total: number) => void
    },
  ): Promise<string> {
    await mkdir(dirname(dest), { recursive: true })
    let response: Response
    try {
      response = await this.fetchImpl(url, {
        redirect: 'follow',
        headers: { 'user-agent': 'dsh-fastsh' },
        signal: AbortSignal.timeout(DOWNLOAD_TIMEOUT_MS),
      })
    } catch (error) {
      throw new EngineError(
        'E_NETWORK',
        `failed to download FastSH: ${error instanceof Error ? error.message : String(error)}`,
      )
    }
    if (!response.ok || response.body === null) {
      throw new EngineError('E_NETWORK', `FastSH download failed: HTTP ${response.status}`)
    }
    const total =
      options.expectedSize > 0
        ? options.expectedSize
        : Number(response.headers.get('content-length')) || 0
    const hash = createHash('sha256')
    let size = 0
    const out = createWriteStream(dest)
    // 顶层监听写流错误，并让所有等待点立即失败，避免未捕获 error 事件崩溃进程。
    const streamFailure = new Promise<never>((_, reject) => {
      out.on('error', (error: Error) => reject(error))
    })
    const reader = response.body.getReader()
    try {
      for (;;) {
        const { done, value } = await Promise.race([reader.read(), streamFailure])
        if (done) break
        const buf = Buffer.from(value)
        size += buf.byteLength
        if (size > MAX_DOWNLOAD_BYTES) {
          throw new EngineError(
            'E_VERIFY_FAILED',
            `FastSH download exceeds ${MAX_DOWNLOAD_BYTES} bytes`,
          )
        }
        hash.update(buf)
        if (!out.write(buf)) {
          await Promise.race([
            new Promise<void>((resolveDrain) => {
              out.once('drain', resolveDrain)
            }),
            streamFailure,
          ])
        }
        options.onProgress?.(size, total)
      }
      await Promise.race([
        new Promise<void>((resolveEnd, rejectEnd) => {
          out.end((error?: Error | null) => (error ? rejectEnd(error) : resolveEnd()))
        }),
        streamFailure,
      ])
    } catch (error) {
      out.destroy()
      try {
        rmSync(dest, { force: true })
      } catch {
        // 目标可能是目录等非普通文件，清理失败时保留原始下载错误
      }
      if (error instanceof EngineError) throw error
      if (
        error instanceof Error &&
        (error.name === 'TimeoutError' || error.name === 'AbortError')
      ) {
        throw new EngineError('E_NETWORK', 'FastSH download timed out or was aborted')
      }
      throw new EngineError(
        'E_NETWORK',
        `FastSH download failed: ${error instanceof Error ? error.message : String(error)}`,
      )
    }
    const digest = hash.digest('hex')
    if (digest !== options.expectedSha) {
      rmSync(dest, { force: true })
      throw new EngineError(
        'E_VERIFY_FAILED',
        `SHA-256 mismatch: expected ${options.expectedSha}, got ${digest}`,
      )
    }
    if (options.expectedSize > 0 && size !== options.expectedSize) {
      rmSync(dest, { force: true })
      throw new EngineError(
        'E_VERIFY_FAILED',
        `size mismatch: expected ${options.expectedSize}, got ${size}`,
      )
    }
    return digest
  }

  private pruneState(state: EngineState): void {
    const keep = new Set<string>()
    if (state.active !== null) keep.add(state.active.version)
    for (const version of state.history) keep.add(version)
    for (const version of Object.keys(state.versions)) {
      if (!keep.has(version)) delete state.versions[version]
    }
    if (!existsSync(this.versionsDir)) return
    for (const entry of readdirSync(this.versionsDir)) {
      if (keep.has(entry)) continue
      try {
        rmSync(join(this.versionsDir, entry), { recursive: true, force: true })
      } catch {
        // 目录被占用时留待下次清理
      }
    }
  }

  private async switchToManaged(
    version: string,
    record: { sha256: string; source: string; installedAt: string },
    skipBeforeSwitch = false,
  ): Promise<void> {
    const state = this.loadState()
    const previousActive = state.active?.version
    const nextRecord = { version, ...record }
    state.versions[version] = nextRecord
    state.active = nextRecord
    if (previousActive !== undefined && previousActive !== version) {
      state.history = [
        previousActive,
        ...state.history.filter((entry) => entry !== previousActive && entry !== version),
      ].slice(0, 1)
    } else {
      state.history = state.history.filter((entry) => entry !== version).slice(0, 1)
    }
    if (!skipBeforeSwitch) await this.options.onBeforeSwitch?.()
    this.pruneState(state)
    writeEngineStateAtomic(this.currentJsonPath, state)
    this.versionByPath.clear()
  }

  private async switchToBundled(): Promise<void> {
    const state = this.loadState()
    const previousActive = state.active?.version
    state.active = null
    if (previousActive !== undefined) {
      state.history = [
        previousActive,
        ...state.history.filter((entry) => entry !== previousActive),
      ].slice(0, 1)
    } else {
      state.history = state.history.slice(0, 1)
    }
    await this.options.onBeforeSwitch?.()
    this.pruneState(state)
    writeEngineStateAtomic(this.currentJsonPath, state)
    this.versionByPath.clear()
  }

  /** 下载、校验、自检并切换到指定兼容版本；任一步失败都保留原版本。 */
  async upgrade(version: string): Promise<EngineStatus> {
    if (!isManagedVersionName(version)) {
      throw new EngineError('E_INVALID_ARGS', `invalid FastSH version: ${version}`)
    }
    try {
      await this.withLock('upgrade', version, async () => {
        const info = await this.loadReleases(true)
        const target = info.compatible.find((entry) => entry.version === version)
        if (target === undefined) {
          const hint =
            info.requiresPluginUpgrade && info.latestStableAny !== null
              ? `fastsh ${info.latestStableAny} requires a newer dsh-fastsh plugin (supported: >= 2.0.1 < 3.0.0)`
              : `fastsh ${version} is not an available compatible release (require >= 2.0.1 < 3.0.0)`
          throw new EngineError('E_UNSUPPORTED_VERSION', hint)
        }
        const state = this.loadState()
        const bundled = this.bundled()
        if (
          (state.active?.version === target.version &&
            isFile(this.managedExePath(target.version))) ||
          (state.active === null && bundled?.version === target.version)
        ) {
          return
        }
        const finalPath = this.managedExePath(target.version)
        const existing = state.versions[target.version]
        if (existing !== undefined && existing.sha256 === target.sha256 && isFile(finalPath)) {
          await this.switchToManaged(target.version, existing)
          return
        }
        const sha = target.sha256 ?? (await this.resolveChecksum(target))
        mkdirSync(join(this.versionsDir, target.version), { recursive: true })
        const tmpPath = finalPath + '.download-' + process.pid
        const received = await this.downloadToFile(target.assetUrl, tmpPath, {
          expectedSha: sha,
          expectedSize: target.size,
          onProgress: (bytes, total) => {
            this.operation = {
              ...(this.operation ?? {
                kind: 'upgrade',
                phase: 'downloading',
                startedAt: this.now(),
              }),
              phase: 'downloading',
              receivedBytes: bytes,
              ...(total > 0 ? { totalBytes: total } : {}),
            }
          },
        })
        this.operation = { ...(this.operation as EngineOperation), phase: 'verifying' }
        try {
          const validate = this.options.validateBinary ?? validateFastshBinary
          await validate(tmpPath, target.version)
        } catch (error) {
          rmSync(tmpPath, { force: true })
          if (error instanceof EngineError) throw error
          throw new EngineError(
            'E_VERIFY_FAILED',
            `fastsh ${target.version} failed validation: ${error instanceof Error ? error.message : String(error)}`,
          )
        }
        // 覆盖目标可执行文件前先释放当前 worker，避免 Windows 上文件被占用（EBUSY）。
        await this.options.onBeforeSwitch?.()
        rmSync(finalPath, { force: true })
        renameSync(tmpPath, finalPath)
        this.operation = { ...(this.operation as EngineOperation), phase: 'switching' }
        const installedAt = this.now()
        await this.switchToManaged(
          target.version,
          {
            sha256: received,
            source: target.assetUrl,
            installedAt,
          },
          true,
        )
        this.operation = { ...(this.operation as EngineOperation), phase: 'done' }
      })
    } catch (error) {
      if (error instanceof EngineError) throw error
      throw new EngineError('E_INTERNAL', error instanceof Error ? error.message : String(error))
    }
    return this.status()
  }

  /** 切换引擎：恢复内置、回退上一版或切换到已安装的托管版本。 */
  async use(target: string): Promise<EngineStatus> {
    if (target.trim() === '') throw new EngineError('E_INVALID_ARGS', 'target is required')
    await this.withLock(
      'use',
      target === 'bundled' || target === 'previous' ? undefined : target,
      async () => {
        if (target === 'bundled') {
          if (this.bundled() === undefined) {
            throw new EngineError('E_NOT_INSTALLED', 'the bundled FastSH binary is not available')
          }
          await this.switchToBundled()
          return
        }
        const state = this.loadState()
        let version: string | undefined
        if (target === 'previous') {
          version = state.history.find((entry) => {
            if (!isManagedVersionName(entry) || state.versions[entry] === undefined) return false
            try {
              return isFile(this.managedExePath(entry))
            } catch {
              return false
            }
          })
          if (version === undefined)
            throw new EngineError('E_NOT_INSTALLED', 'no previous FastSH version is installed')
        } else {
          if (!isManagedVersionName(target))
            throw new EngineError('E_INVALID_ARGS', `invalid target: ${target}`)
          if (!isCompatibleVersionString(target)) {
            throw new EngineError(
              'E_UNSUPPORTED_VERSION',
              `fastsh ${target} is outside the supported range >= 2.0.1 < 3.0.0`,
            )
          }
          const record = state.versions[target]
          if (record === undefined || !isFile(this.managedExePath(target))) {
            throw new EngineError('E_NOT_INSTALLED', `fastsh ${target} is not installed`)
          }
          version = target
        }
        const record = state.versions[version]
        if (record === undefined)
          throw new EngineError('E_NOT_INSTALLED', `fastsh ${version} is not installed`)
        await this.switchToManaged(version, {
          sha256: record.sha256,
          source: record.source,
          installedAt: record.installedAt,
        })
      },
    )
    return this.status()
  }
}
