import type { BackendConfig, BackendKind, Capability } from '../types.js'
import { braveAdapter } from './brave.js'
import { exaAdapter } from './exa.js'
import { firecrawlAdapter } from './firecrawl.js'
import { jinaAdapter } from './jina.js'
import { tavilyAdapter } from './tavily.js'
import { tinyfishAdapter } from './tinyfish.js'
import type { SearchAdapter } from './types.js'

const ADAPTERS: Record<BackendKind, SearchAdapter> = {
  exa: exaAdapter,
  tavily: tavilyAdapter,
  tinyfish: tinyfishAdapter,
  jina: jinaAdapter,
  firecrawl: firecrawlAdapter,
  brave: braveAdapter,
}

export function adapterFor(kind: BackendKind): SearchAdapter {
  return ADAPTERS[kind]
}

/** Config-level check: can this backend row serve the capability right now (no network)? */
export function isCapable(backend: BackendConfig, capability: Capability): boolean {
  const adapter = ADAPTERS[backend.kind]
  if (adapter === undefined) return false
  if (!adapter.supports(backend, capability)) return false
  return capability === 'search'
    ? typeof adapter.search === 'function'
    : typeof adapter.fetch === 'function'
}

export { ADAPTERS }
export type { SearchAdapter }
