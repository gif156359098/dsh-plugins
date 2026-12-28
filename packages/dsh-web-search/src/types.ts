export type BackendKind = 'exa' | 'tavily' | 'tinyfish' | 'jina' | 'firecrawl' | 'brave'
export type QuotaPeriod = 'none' | 'day' | 'month' | 'once'
export type Capability = 'search' | 'fetch'

/** One configured backend row (resolved, plain object). */
export interface BackendConfig {
  id: string
  kind: BackendKind
  label: string
  enabled: boolean
  apiKey: string
  priority: number
  search: boolean
  fetch: boolean
  quotaPeriod: QuotaPeriod
  quotaLimit: number
  searchCost: number
  fetchCost: number
}

export interface ResolvedConfig {
  enabled: boolean
  backendTimeoutMs: number
  totalTimeoutMs: number
  cooldownMs: number
  backends: BackendConfig[]
}

export interface RemoteUsage {
  remaining?: number
  limit?: number
  used?: number
  resetAt?: number
}

export interface RemoteUsageSnapshot extends RemoteUsage {
  checkedAt: number
  error?: string
}

export interface QuotaView {
  period: QuotaPeriod
  limit: number
  used: number
  /** Remaining from the local ledger, or undefined when no quota is tracked. */
  remaining?: number
  resetAt?: number
  /** Remote provider-reported usage (Tavily / Firecrawl), when available. */
  remote?: RemoteUsageSnapshot
}

export interface BackendStatus {
  id: string
  kind: BackendKind
  label: string
  enabled: boolean
  hasKey: boolean
  priority: number
  search: boolean
  fetch: boolean
  /** Whether this backend can currently serve search / fetch (config-level). */
  searchCapable: boolean
  fetchCapable: boolean
  quota: QuotaView
  cooldownUntil?: number
  lastError?: string
  lastErrorCode?: string
  lastErrorAt?: number
  lastSuccessAt?: number
}

export interface ProviderStatus {
  enabled: boolean
  providerId: string
  available: { search: boolean; fetch: boolean }
  backends: BackendStatus[]
  updatedAt: number
}
