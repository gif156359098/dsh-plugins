import type { WebFetchResult, WebSearchResult } from '@deepseek-ai/dsh-web'
import type { BackendConfig, BackendKind, Capability, RemoteUsage } from '../types.js'

export interface AdapterContext {
  timeoutMs: number
  signal?: AbortSignal
}

export interface SearchAdapter {
  readonly kind: BackendKind
  /** Local capability check (key present, endpoint supported). */
  supports(backend: BackendConfig, capability: Capability): boolean
  search?(
    backend: BackendConfig,
    query: string,
    maxResults: number,
    ctx: AdapterContext,
  ): Promise<WebSearchResult>
  fetch?(backend: BackendConfig, url: string, ctx: AdapterContext): Promise<WebFetchResult>
  /** Optional provider usage endpoint (only when the backend has a usable key). */
  usage?(backend: BackendConfig, ctx: AdapterContext): Promise<RemoteUsage | null>
}
