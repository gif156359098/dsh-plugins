import z from '@deepseek-ai/schemastery'
import { settingsNamespace } from '@deepseek-ai/dsh-settings'

/** 设置命名空间（设置中心「记忆中心」页与 host 共享）。 */
export const NS = settingsNamespace('memsearch')

/** 记忆中心配置 schema：capture/inject/summarize 总开关 + summarizeMode。 */
export const Config = z.object({
  captureEnabled: z.boolean().default(true),
  injectEnabled: z.boolean().default(true),
  summarizeEnabled: z.boolean().default(true),
  summarizeMode: z.union(['auto', 'dsh-headless', 'custom-llm']).default('auto'),
})

/** 解析后的配置形态（schemastery 3.18.1 无 z.infer，结构镜像 Config）。 */
export interface MemsearchConfig {
  captureEnabled: boolean
  injectEnabled: boolean
  summarizeEnabled: boolean
  summarizeMode: 'auto' | 'dsh-headless' | 'custom-llm'
}

export const SUMMARIZE_MODES = ['auto', 'dsh-headless', 'custom-llm'] as const

export const DEFAULT_AGENT_NAME = 'DeepSeek Harness'
export const MEMSEARCH_MARKER = '[memsearch] Memory available.'
export const SEARCH_TOP_K = 5
export const SEARCH_TIMEOUT_MS = 15000
export const SUMMARIZE_TIMEOUT_MS = 30000
export const CAPTURE_MAX_CHARS = 6000
export const INJECT_SNIPPET_CHARS = 180
export const DAILY_FILE_RE = /^\d{4}-\d{2}-\d{2}\.md$/
export const MAINTENANCE_INTERVAL_MS = 6 * 60 * 60 * 1000
