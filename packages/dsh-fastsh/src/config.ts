import type { Volatile } from '@deepseek-ai/cordis'
import z from '@deepseek-ai/schemastery'
import {
  markVolatile,
  readBooleanField,
  readNumberField,
  readStringField,
} from './volatile-field.js'

export type DiscoveryMode = 'on-demand' | 'eager'

export const DEFAULT_TIMEOUT_MS = 60000
export const MIN_TIMEOUT_MS = 1000
export const MAX_TIMEOUT_MS = 1800000
export const DEFAULT_DISCOVERY_MODE: DiscoveryMode = 'on-demand'

export const Config = z.object({
  persistent: markVolatile(
    z
      .boolean()
      .default(true)
      .description(
        'Keep a resident fastsh.exe process (shares its cache and background sessions). When off, each call starts fastsh.exe and stops it after the call completes.',
      ),
  ),
  fastshPath: markVolatile(
    z
      .string()
      .default('')
      .description(
        'Path to fastsh.exe. Leave empty to prefer the bundled or upgraded FastSH, then DSH_FASTSH_PATH, PATH, and %LOCALAPPDATA%\\fastsh\\fastsh.exe.',
      ),
  ),
  discoveryMode: markVolatile(
    z
      .union(['on-demand', 'eager'])
      .default('on-demand')
      .description(
        'on-demand registers only the core tools and loads the rest through fastsh_discover; eager registers every tool at startup.',
      ),
  ),
  timeoutMs: markVolatile(
    z
      .natural()
      .min(MIN_TIMEOUT_MS)
      .max(MAX_TIMEOUT_MS)
      .default(DEFAULT_TIMEOUT_MS)
      .description('Default command timeout in milliseconds.'),
  ),
})

export interface FastshConfig {
  persistent: Volatile<boolean | undefined>
  fastshPath: Volatile<string | undefined>
  discoveryMode: Volatile<string | undefined>
  timeoutMs: Volatile<number | undefined>
}

export interface ResolvedSettings {
  persistent: boolean
  fastshPath: string
  discoveryMode: DiscoveryMode
  timeoutMs: number
}

export function readSettings(config: FastshConfig | undefined): ResolvedSettings {
  const persistent = readBooleanField(config?.persistent, true)
  const fastshPath = readStringField(config?.fastshPath, '').trim()
  const discoveryMode: DiscoveryMode =
    readStringField(config?.discoveryMode, DEFAULT_DISCOVERY_MODE) === 'eager'
      ? 'eager'
      : 'on-demand'
  const rawTimeout = readNumberField(config?.timeoutMs, DEFAULT_TIMEOUT_MS)
  const timeoutMs = Math.min(MAX_TIMEOUT_MS, Math.max(MIN_TIMEOUT_MS, Math.floor(rawTimeout)))
  return { persistent, fastshPath, discoveryMode, timeoutMs }
}
