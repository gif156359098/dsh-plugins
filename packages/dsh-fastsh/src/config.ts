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
export const DEFAULT_DISCOVERY_MODE: DiscoveryMode = 'eager'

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
      .default('eager')
      .description(
        'eager (default) registers every dsh-fastsh tool at startup so FastSH can replace the official tools; on-demand registers only the core tools and loads the rest through fastsh_discover.',
      ),
  ),
  replaceOfficialTools: markVolatile(
    z
      .boolean()
      .default(false)
      .description(
        'When on, PTC agents with a healthy FastSH hide the equivalent official tools (pwsh, bash, read, write, edit, apply_patch, grep, glob) and rewrite their prompt guidance to the dsh-fastsh equivalents. Other tools such as read_image and third-party plugins stay visible; turning this off or unloading the plugin restores the official tools.',
      ),
  ),
  preserveOfficialBash: markVolatile(
    z
      .boolean()
      .default(false)
      .description(
        'When replaceOfficialTools is on, keep the official bash tool and its prompt guidance instead of hiding or rewriting them. Use this when bash is backed by an OS-sandboxed executor such as Niubash and should coexist with fastsh_run. Default off keeps the existing all-tools replacement behavior.',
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
  replaceOfficialTools: Volatile<boolean | undefined>
  preserveOfficialBash: Volatile<boolean | undefined>
  timeoutMs: Volatile<number | undefined>
}

export interface ResolvedSettings {
  persistent: boolean
  fastshPath: string
  discoveryMode: DiscoveryMode
  replaceOfficialTools: boolean
  preserveOfficialBash: boolean
  timeoutMs: number
}

export function readSettings(config: FastshConfig | undefined): ResolvedSettings {
  const persistent = readBooleanField(config?.persistent, true)
  const fastshPath = readStringField(config?.fastshPath, '').trim()
  const rawMode = readStringField(config?.discoveryMode, DEFAULT_DISCOVERY_MODE)
  const discoveryMode: DiscoveryMode =
    rawMode === 'on-demand' || rawMode === 'eager' ? rawMode : DEFAULT_DISCOVERY_MODE
  const replaceOfficialTools = readBooleanField(config?.replaceOfficialTools, false)
  const preserveOfficialBash = readBooleanField(config?.preserveOfficialBash, false)
  const rawTimeout = readNumberField(config?.timeoutMs, DEFAULT_TIMEOUT_MS)
  const timeoutMs = Math.min(MAX_TIMEOUT_MS, Math.max(MIN_TIMEOUT_MS, Math.floor(rawTimeout)))
  return {
    persistent,
    fastshPath,
    discoveryMode,
    replaceOfficialTools,
    preserveOfficialBash,
    timeoutMs,
  }
}
