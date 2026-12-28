import type { BackendConfig, BackendKind, QuotaPeriod } from './types.js'

export const PROVIDER_ID = 'dsh-web-search'
export const SETTINGS_NAMESPACE = 'dsh-web-search'

export const BACKEND_KINDS: readonly BackendKind[] = [
  'exa',
  'tavily',
  'tinyfish',
  'jina',
  'firecrawl',
  'brave',
]
export const QUOTA_PERIODS: readonly QuotaPeriod[] = ['none', 'day', 'month', 'once']

export interface BackendTemplate {
  kind: BackendKind
  label: string
  search: boolean
  fetch: boolean
  quotaPeriod: QuotaPeriod
  quotaLimit: number
  searchCost: number
  fetchCost: number
  freeHint: string
}

/** Per-kind defaults used by the schema, by adding a backend, and by normalization. */
export const BACKEND_TEMPLATES: Record<BackendKind, BackendTemplate> = {
  exa: {
    kind: 'exa',
    label: 'Exa',
    search: true,
    fetch: true,
    quotaPeriod: 'month',
    quotaLimit: 2500,
    searchCost: 1,
    fetchCost: 0.25,
    freeHint: 'Starter: $10 credits/month (~2500 searches)',
  },
  tavily: {
    kind: 'tavily',
    label: 'Tavily',
    search: true,
    fetch: true,
    quotaPeriod: 'month',
    quotaLimit: 1000,
    searchCost: 1,
    fetchCost: 0.2,
    freeHint: 'Researcher: 1000 credits/month',
  },
  tinyfish: {
    kind: 'tinyfish',
    label: 'TinyFish',
    search: true,
    fetch: true,
    quotaPeriod: 'day',
    quotaLimit: 1000,
    searchCost: 1,
    fetchCost: 1,
    freeHint: 'Hobby: 500 searches/hour, 1000 fetches/day',
  },
  jina: {
    kind: 'jina',
    label: 'Jina',
    search: true,
    fetch: true,
    quotaPeriod: 'none',
    quotaLimit: 0,
    searchCost: 1,
    fetchCost: 1,
    freeHint: 'Free key: 10M tokens; Reader also works keyless (20 RPM)',
  },
  firecrawl: {
    kind: 'firecrawl',
    label: 'Firecrawl',
    search: true,
    fetch: true,
    quotaPeriod: 'month',
    quotaLimit: 1000,
    searchCost: 2,
    fetchCost: 1,
    freeHint: 'Free: 1000 credits/month',
  },
  brave: {
    kind: 'brave',
    label: 'Brave Search',
    search: true,
    fetch: false,
    quotaPeriod: 'month',
    quotaLimit: 1000,
    searchCost: 1,
    fetchCost: 0,
    freeHint: '$5 free credits/month (~1000 searches)',
  },
}

export interface SignupTip {
  kind: BackendKind
  url: string
}

export const SIGNUP_TIPS: readonly SignupTip[] = [
  { kind: 'exa', url: 'https://dashboard.exa.ai/api-keys' },
  { kind: 'tavily', url: 'https://app.tavily.com/home' },
  { kind: 'tinyfish', url: 'https://agent.tinyfish.ai' },
  { kind: 'jina', url: 'https://jina.ai/api-dashboard/' },
  { kind: 'firecrawl', url: 'https://www.firecrawl.dev/app/api-keys' },
  { kind: 'brave', url: 'https://api-dashboard.search.brave.com/app/keys' },
]

export function makeBackend(
  id: string,
  kind: BackendKind,
  overrides: Partial<BackendConfig> = {},
): BackendConfig {
  const t = BACKEND_TEMPLATES[kind]
  return {
    id,
    kind,
    label: overrides.label ?? t.label,
    enabled: overrides.enabled ?? true,
    apiKey: overrides.apiKey ?? '',
    priority: overrides.priority ?? 100,
    search: overrides.search ?? t.search,
    fetch: overrides.fetch ?? t.fetch,
    quotaPeriod: overrides.quotaPeriod ?? t.quotaPeriod,
    quotaLimit: overrides.quotaLimit ?? t.quotaLimit,
    searchCost: overrides.searchCost ?? t.searchCost,
    fetchCost: overrides.fetchCost ?? t.fetchCost,
  }
}

/** Preconfigured keyless backends: search works out of the box, fetch prefers Jina Reader. */
export function defaultBackends(): BackendConfig[] {
  return [
    makeBackend('exa-keyless', 'exa', {
      label: 'Exa MCP (keyless)',
      priority: 10,
      quotaPeriod: 'none',
      quotaLimit: 0,
      searchCost: 1,
      fetchCost: 1,
    }),
    makeBackend('tavily-keyless', 'tavily', {
      label: 'Tavily (keyless)',
      priority: 20,
      quotaPeriod: 'none',
      quotaLimit: 0,
      searchCost: 1,
      fetchCost: 1,
    }),
    makeBackend('jina-keyless', 'jina', {
      label: 'Jina Reader (keyless)',
      priority: 30,
      search: false,
      fetch: true,
      quotaPeriod: 'none',
      quotaLimit: 0,
      searchCost: 1,
      fetchCost: 1,
    }),
  ]
}

/** New backend row for the "add backend" action. */
export function backendTemplate(kind: BackendKind, id: string, priority: number): BackendConfig {
  return makeBackend(id, kind, { priority })
}

function isKind(value: unknown): value is BackendKind {
  return typeof value === 'string' && (BACKEND_KINDS as readonly string[]).includes(value)
}

function isPeriod(value: unknown): value is QuotaPeriod {
  return typeof value === 'string' && (QUOTA_PERIODS as readonly string[]).includes(value)
}

function nonNegative(value: unknown, fallback: number): number {
  return typeof value === 'number' && Number.isFinite(value) && value >= 0 ? value : fallback
}

/** Normalize one raw row (config, partial user edit or legacy shape) into a complete BackendConfig. */
export function normalizeBackend(raw: unknown, index: number): BackendConfig {
  const r = raw !== null && typeof raw === 'object' ? (raw as Record<string, unknown>) : {}
  const kind: BackendKind = isKind(r.kind) ? r.kind : 'exa'
  const t = BACKEND_TEMPLATES[kind]
  const label = typeof r.label === 'string' && r.label.trim() !== '' ? r.label.trim() : t.label
  const id =
    typeof r.id === 'string' && r.id.trim() !== '' ? r.id.trim() : `${kind}-${String(index + 1)}`
  const priority = typeof r.priority === 'number' && Number.isFinite(r.priority) ? r.priority : 100
  return {
    id,
    kind,
    label,
    enabled: typeof r.enabled === 'boolean' ? r.enabled : true,
    apiKey: typeof r.apiKey === 'string' ? r.apiKey.trim() : '',
    priority,
    search: typeof r.search === 'boolean' ? r.search : t.search,
    fetch: typeof r.fetch === 'boolean' ? r.fetch : t.fetch,
    quotaPeriod: isPeriod(r.quotaPeriod) ? r.quotaPeriod : t.quotaPeriod,
    quotaLimit: nonNegative(r.quotaLimit, t.quotaLimit),
    searchCost: nonNegative(r.searchCost, t.searchCost),
    fetchCost: nonNegative(r.fetchCost, t.fetchCost),
  }
}

export function normalizeBackends(raw: unknown): BackendConfig[] {
  const list = Array.isArray(raw) ? raw : defaultBackends()
  const seen = new Set<string>()
  return list.map((entry, index) => {
    const backend = normalizeBackend(entry, index)
    let id = backend.id
    let n = 2
    while (seen.has(id)) {
      id = `${backend.id}-${String(n)}`
      n += 1
    }
    seen.add(id)
    return { ...backend, id }
  })
}

export function kindLabel(kind: BackendKind): string {
  return BACKEND_TEMPLATES[kind].label
}
