import {
  WebError,
  type WebFetchRequest,
  type WebFetchResult,
  type WebSearchRequest,
  type WebSearchResult,
} from '@deepseek-ai/dsh-web'
import { adapterFor, isCapable } from './backends/index.js'
import { BackendError, errorMessage } from './backends/errors.js'
import { PROVIDER_ID } from './config.js'
import type { StateStore, BackendState } from './state.js'
import type {
  BackendConfig,
  BackendStatus,
  Capability,
  ProviderStatus,
  QuotaView,
  ResolvedConfig,
} from './types.js'

function isAborted(signal: AbortSignal | undefined): boolean {
  return signal?.aborted === true
}

export const REMOTE_REFRESH_MS = 5 * 60 * 1000
export const REMOTE_FRESH_MS = 10 * 60 * 1000

export interface RouterDeps {
  getConfig: () => ResolvedConfig
  stateStore: StateStore
  now?: () => number
}

function formatNumber(value: number): string {
  return Number.isInteger(value) ? String(value) : String(Math.round(value * 100) / 100)
}

function costOf(backend: BackendConfig, capability: Capability): number {
  return capability === 'search' ? backend.searchCost : backend.fetchCost
}

export class WebSearchRouter {
  private readonly inFlightUsage = new Map<string, Promise<void>>()
  private readonly now: () => number

  constructor(private readonly deps: RouterDeps) {
    this.now = deps.now ?? (() => Date.now())
  }

  /** Enabled backends that can serve the capability, ordered by priority then config order. */
  private candidates(capability: Capability, config: ResolvedConfig): BackendConfig[] {
    return config.backends
      .map((backend, index) => ({ backend, index }))
      .filter(({ backend }) => backend.enabled && isCapable(backend, capability))
      .sort((a, b) => a.backend.priority - b.backend.priority || a.index - b.index)
      .map(({ backend }) => backend)
  }

  available(capability: Capability, config = this.deps.getConfig()): boolean {
    return config.enabled && this.candidates(capability, config).length > 0
  }

  private skipReason(
    backend: BackendConfig,
    capability: Capability,
    state: BackendState,
    now: number,
  ): string | undefined {
    const health = state.health
    if (health.cooldownUntil !== undefined && health.cooldownUntil > now) {
      const seconds = Math.max(1, Math.ceil((health.cooldownUntil - now) / 1000))
      const reason = health.lastError !== undefined ? `：${health.lastError}` : ''
      return `冷却中（${String(seconds)}s）${reason}`
    }
    const cost = costOf(backend, capability)
    const remote = state.remote
    const remoteFresh =
      remote !== undefined &&
      remote.error === undefined &&
      remote.remaining !== undefined &&
      now - remote.checkedAt <= REMOTE_FRESH_MS
    if (remoteFresh && remote.remaining !== undefined) {
      if (remote.remaining + 1e-9 < cost) {
        return `服务商额度不足（剩余 ${formatNumber(remote.remaining)}）`
      }
      return undefined
    }
    if (backend.quotaPeriod !== 'none' && backend.quotaLimit > 0) {
      if (
        state.quota.used >= backend.quotaLimit ||
        state.quota.used + cost > backend.quotaLimit + 1e-9
      ) {
        return `本地额度已用尽（${formatNumber(state.quota.used)}/${formatNumber(backend.quotaLimit)}）`
      }
    }
    return undefined
  }

  private recordSuccess(backend: BackendConfig, capability: Capability, now: number): void {
    const cost = costOf(backend, capability)
    this.deps.stateStore.update(backend.id, backend.quotaPeriod, now, (state) => {
      state.quota.used = Math.round((state.quota.used + cost) * 1000) / 1000
      state.health.lastSuccessAt = now
      delete state.health.cooldownUntil
      delete state.health.lastError
      delete state.health.lastErrorCode
      delete state.health.lastErrorAt
    })
  }

  private recordFailure(
    backend: BackendConfig,
    err: BackendError,
    config: ResolvedConfig,
    now: number,
  ): void {
    this.deps.stateStore.update(backend.id, backend.quotaPeriod, now, (state) => {
      state.health.lastError = err.message.slice(0, 500)
      state.health.lastErrorCode = err.code
      state.health.lastErrorAt = now
      if (!err.penalize) return
      let cooldown = config.cooldownMs
      if (err.code === 'quota' || err.code === 'auth') {
        cooldown = Math.max(config.cooldownMs * 5, 5 * 60 * 1000)
      } else if (err.code === 'rate_limit') {
        cooldown =
          err.retryAfterMs !== undefined
            ? Math.max(1000, Math.min(err.retryAfterMs, 60 * 60 * 1000))
            : config.cooldownMs
      }
      state.health.cooldownUntil = now + cooldown
      if (err.code === 'quota') {
        if (backend.quotaPeriod !== 'none' && backend.quotaLimit > 0) {
          state.quota.used = Math.max(state.quota.used, backend.quotaLimit)
        }
        if (state.remote !== undefined) {
          state.remote = { ...state.remote, remaining: 0, checkedAt: now, error: undefined }
        }
      }
    })
  }

  private async runSearch(
    backend: BackendConfig,
    request: WebSearchRequest,
    timeoutMs: number,
    signal: AbortSignal | undefined,
  ): Promise<WebSearchResult> {
    const adapter = adapterFor(backend.kind)
    if (adapter.search === undefined) {
      throw new BackendError(`${backend.label} does not support search`, 'bad_request')
    }
    return adapter.search(backend, request.query, request.maxResults ?? 10, { timeoutMs, signal })
  }

  private async runFetch(
    backend: BackendConfig,
    request: WebFetchRequest,
    timeoutMs: number,
    signal: AbortSignal | undefined,
  ): Promise<WebFetchResult> {
    const adapter = adapterFor(backend.kind)
    if (adapter.fetch === undefined) {
      throw new BackendError(`${backend.label} does not support fetch`, 'bad_request')
    }
    return adapter.fetch(backend, request.url, { timeoutMs, signal })
  }

  private async run(
    capability: Capability,
    request: WebSearchRequest | WebFetchRequest,
    signal: AbortSignal | undefined,
  ): Promise<WebSearchResult | WebFetchResult> {
    const config = this.deps.getConfig()
    if (!config.enabled) {
      throw new WebError(
        'dsh-web-search is disabled in plugin settings',
        'WEB_PROVIDER_UNAVAILABLE',
      )
    }
    const candidates = this.candidates(capability, config)
    if (candidates.length === 0) {
      throw new WebError(
        `No usable ${capability} backend is configured in dsh-web-search`,
        'WEB_PROVIDER_UNAVAILABLE',
      )
    }
    const attempts: string[] = []
    const deadline = this.now() + config.totalTimeoutMs
    for (const backend of candidates) {
      if (isAborted(signal)) throw new WebError('Web request aborted', 'WEB_ABORTED')
      const now = this.now()
      this.maybeRefreshUsage(backend, now)
      const state = this.deps.stateStore.snapshot(backend.id, backend.quotaPeriod, now)
      const skip = this.skipReason(backend, capability, state, now)
      if (skip !== undefined) {
        attempts.push(`${backend.label}: ${skip}`)
        continue
      }
      const remaining = deadline - now
      if (remaining <= 0) {
        attempts.push(`${backend.label}: total timeout exhausted`)
        break
      }
      const timeoutMs = Math.max(1, Math.min(config.backendTimeoutMs, remaining))
      try {
        const result =
          capability === 'search'
            ? await this.runSearch(backend, request as WebSearchRequest, timeoutMs, signal)
            : await this.runFetch(backend, request as WebFetchRequest, timeoutMs, signal)
        this.recordSuccess(backend, capability, this.now())
        return result
      } catch (error) {
        if (isAborted(signal)) throw new WebError('Web request aborted', 'WEB_ABORTED')
        const err =
          error instanceof BackendError
            ? error
            : new BackendError(errorMessage(error), 'server', { cause: error })
        if (err.code === 'aborted') throw new WebError('Web request aborted', 'WEB_ABORTED')
        this.recordFailure(backend, err, config, this.now())
        attempts.push(`${backend.label}: ${err.message}`)
        if (!err.failover) break
      }
    }
    throw new WebError(
      `All web ${capability} backends failed: ${attempts.join('; ')}. Add a free API key in the dsh-web-search plugin settings, or retry later.`,
      'WEB_PROVIDER_ERROR',
    )
  }

  async search(request: WebSearchRequest, signal?: AbortSignal): Promise<WebSearchResult> {
    const query = request.query.trim()
    if (query === '') throw new WebError('Search query is empty', 'WEB_INVALID_REQUEST')
    return (await this.run('search', { ...request, query }, signal)) as WebSearchResult
  }

  async fetch(request: WebFetchRequest, signal?: AbortSignal): Promise<WebFetchResult> {
    let parsed: URL
    try {
      parsed = new URL(request.url)
    } catch {
      throw new WebError(`Invalid fetch URL: ${request.url}`, 'WEB_FETCH_INVALID_URL')
    }
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
      throw new WebError(
        `Unsupported fetch URL scheme: ${parsed.protocol}`,
        'WEB_FETCH_INVALID_URL',
      )
    }
    return (await this.run('fetch', request, signal)) as WebFetchResult
  }

  private maybeRefreshUsage(backend: BackendConfig, now: number): void {
    const adapter = adapterFor(backend.kind)
    if (adapter.usage === undefined) return
    const state = this.deps.stateStore.snapshot(backend.id, backend.quotaPeriod, now)
    const remote = state.remote
    if (remote !== undefined && now - remote.checkedAt < REMOTE_REFRESH_MS) return
    void this.refreshBackendUsage(backend).catch(() => {})
  }

  private refreshBackendUsage(backend: BackendConfig): Promise<void> {
    const existing = this.inFlightUsage.get(backend.id)
    if (existing !== undefined) return existing
    const adapter = adapterFor(backend.kind)
    if (adapter.usage === undefined) return Promise.resolve()
    const config = this.deps.getConfig()
    const task = (async () => {
      const now = this.now()
      try {
        const usage = await adapter.usage!(backend, {
          timeoutMs: Math.min(8000, config.backendTimeoutMs),
        })
        this.deps.stateStore.update(backend.id, backend.quotaPeriod, this.now(), (state) => {
          if (usage === null) {
            state.remote = { checkedAt: now }
          } else {
            state.remote = { ...usage, checkedAt: now }
          }
        })
      } catch (error) {
        const message = errorMessage(error)
        this.deps.stateStore.update(backend.id, backend.quotaPeriod, this.now(), (state) => {
          const previous = state.remote
          state.remote = {
            ...(previous ?? {}),
            checkedAt: now,
            error: message.slice(0, 300),
          }
        })
      }
    })()
    this.inFlightUsage.set(backend.id, task)
    void task.finally(() => {
      this.inFlightUsage.delete(backend.id)
    })
    return task
  }

  /** Force a remote usage refresh for all (or selected) backends and return the fresh status. */
  async refreshUsage(ids?: readonly string[]): Promise<ProviderStatus> {
    const config = this.deps.getConfig()
    const selected = config.backends.filter(
      (backend) =>
        (ids === undefined || ids.includes(backend.id)) &&
        adapterFor(backend.kind).usage !== undefined &&
        backend.apiKey.trim() !== '',
    )
    await Promise.all(selected.map((backend) => this.refreshBackendUsage(backend).catch(() => {})))
    return this.status()
  }

  status(): ProviderStatus {
    const config = this.deps.getConfig()
    const now = this.now()
    this.deps.stateStore.prune(new Set(config.backends.map((backend) => backend.id)))
    const backends: BackendStatus[] = config.backends.map((backend) => {
      const state = this.deps.stateStore.snapshot(backend.id, backend.quotaPeriod, now)
      const remaining =
        backend.quotaPeriod !== 'none' && backend.quotaLimit > 0
          ? Math.max(0, backend.quotaLimit - state.quota.used)
          : undefined
      const quota: QuotaView = {
        period: backend.quotaPeriod,
        limit: backend.quotaLimit,
        used: state.quota.used,
        remaining,
        resetAt: state.quota.resetAt,
        remote: state.remote,
      }
      const status: BackendStatus = {
        id: backend.id,
        kind: backend.kind,
        label: backend.label,
        enabled: backend.enabled,
        hasKey: backend.apiKey.trim() !== '',
        priority: backend.priority,
        search: backend.search,
        fetch: backend.fetch,
        searchCapable: isCapable(backend, 'search'),
        fetchCapable: isCapable(backend, 'fetch'),
        quota,
      }
      if (state.health.cooldownUntil !== undefined && state.health.cooldownUntil > now) {
        status.cooldownUntil = state.health.cooldownUntil
      }
      if (state.health.lastError !== undefined) {
        status.lastError = state.health.lastError
        status.lastErrorCode = state.health.lastErrorCode
        status.lastErrorAt = state.health.lastErrorAt
      }
      if (state.health.lastSuccessAt !== undefined)
        status.lastSuccessAt = state.health.lastSuccessAt
      return status
    })
    return {
      enabled: config.enabled,
      providerId: PROVIDER_ID,
      available: {
        search: this.available('search', config),
        fetch: this.available('fetch', config),
      },
      backends,
      updatedAt: now,
    }
  }
}
