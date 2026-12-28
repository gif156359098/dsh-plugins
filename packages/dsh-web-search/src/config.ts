import type { Volatile } from '@deepseek-ai/cordis'
import z from '@deepseek-ai/schemastery'
import type { BackendConfig, ResolvedConfig } from './types.js'
import { defaultBackends, normalizeBackends } from './shared.js'
import {
  markVolatile,
  readArrayField,
  readBooleanField,
  readNumberField,
} from './volatile-field.js'

export {
  BACKEND_KINDS,
  BACKEND_TEMPLATES,
  PROVIDER_ID,
  QUOTA_PERIODS,
  SETTINGS_NAMESPACE,
  SIGNUP_TIPS,
  backendTemplate,
  defaultBackends,
  kindLabel,
  makeBackend,
  normalizeBackend,
  normalizeBackends,
} from './shared.js'
export type { BackendTemplate, SignupTip } from './shared.js'

export const DEFAULT_ENABLED = true
export const DEFAULT_BACKEND_TIMEOUT_MS = 15000
export const DEFAULT_TOTAL_TIMEOUT_MS = 45000
export const DEFAULT_COOLDOWN_MS = 60000

const BackendSchema = z.object({
  id: z.string().default(''),
  kind: z.union(['exa', 'tavily', 'tinyfish', 'jina', 'firecrawl', 'brave']).default('exa'),
  label: z.string().default(''),
  enabled: z.boolean().default(true),
  apiKey: z.string().role('secret').default(''),
  priority: z.number().default(100),
  search: z.boolean().default(true),
  fetch: z.boolean().default(true),
  quotaPeriod: z.union(['none', 'day', 'month', 'once']).default('none'),
  quotaLimit: z.number().min(0).default(0),
  searchCost: z.number().min(0).default(1),
  fetchCost: z.number().min(0).default(1),
})

export const Config = z.object({
  enabled: markVolatile(z.boolean().default(DEFAULT_ENABLED)),
  backendTimeoutMs: markVolatile(
    z.natural().min(1000).max(120000).default(DEFAULT_BACKEND_TIMEOUT_MS),
  ),
  totalTimeoutMs: markVolatile(z.natural().min(1000).max(300000).default(DEFAULT_TOTAL_TIMEOUT_MS)),
  cooldownMs: markVolatile(z.natural().min(1000).max(3600000).default(DEFAULT_COOLDOWN_MS)),
  backends: markVolatile(z.array(BackendSchema).default(defaultBackends())),
})

export interface WebSearchConfig {
  enabled: Volatile<boolean | undefined>
  backendTimeoutMs: Volatile<number | undefined>
  totalTimeoutMs: Volatile<number | undefined>
  cooldownMs: Volatile<number | undefined>
  backends: Volatile<BackendConfig[] | undefined>
}

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, Math.round(value)))
}

export function readConfig(config: WebSearchConfig | undefined): ResolvedConfig {
  const rawBackends = readArrayField<unknown>(config?.backends, defaultBackends())
  return {
    enabled: readBooleanField(config?.enabled, DEFAULT_ENABLED),
    backendTimeoutMs: clamp(
      readNumberField(config?.backendTimeoutMs, DEFAULT_BACKEND_TIMEOUT_MS),
      1000,
      120000,
    ),
    totalTimeoutMs: clamp(
      readNumberField(config?.totalTimeoutMs, DEFAULT_TOTAL_TIMEOUT_MS),
      1000,
      300000,
    ),
    cooldownMs: clamp(readNumberField(config?.cooldownMs, DEFAULT_COOLDOWN_MS), 1000, 3600000),
    backends: normalizeBackends(rawBackends),
  }
}
