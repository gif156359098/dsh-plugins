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
export const SEARCH_TOP_K = 3
export const SEARCH_TIMEOUT_MS = 15000
export const SUMMARIZE_TIMEOUT_MS = 30000
export const CAPTURE_MAX_CHARS = 6000
/** summarizer 输入上限：摘要子代理请求只发前 N 字符，降低低命中请求体积。 */
export const SUMMARIZE_INPUT_CHARS = 3000
export const INJECT_SNIPPET_CHARS = 120
/** 注入片段最低相似度；旧 CLI 无 score 字段时不参与过滤。 */
export const INJECT_MIN_SCORE = 0.15
/** 注入搜索结果的进程内缓存 TTL（同一 query 短时间复用）。 */
export const INJECT_SEARCH_CACHE_TTL_MS = 60 * 1000
/**
 * 首轮注入搜索预算：超过预算立即放行模型（跳过本次注入，不阻塞模型开始工作），
 * 搜索结果在后台完成后进入缓存，供同会话后续轮次 / 相近 query 复用。
 * memsearch CLI 每次调用都是 Python 冷启动（Windows 上实测 --version ~1.2s、
 * search + ONNX 模型加载 ~3.9s），预算默认 1s：注入是尽力而为，延迟是可配置止损。
 */
export const INJECT_SEARCH_BUDGET_MS = 1000
/** 搜索确定性失败后的跳过冷却：环境问题（如 Windows 无 milvus-lite wheel）下不再每次首轮白等冷启动。 */
export const SEARCH_FAILURE_BACKOFF_MS = 10 * 60 * 1000
/** 同会话两次注入的最小间隔（记忆文件无变化时更久，不再逐轮注入）。 */
export const REINJECT_INTERVAL_MS = 10 * 60 * 1000
export const DAILY_FILE_RE = /^\d{4}-\d{2}-\d{2}\.md$/
export const MAINTENANCE_INTERVAL_MS = 6 * 60 * 60 * 1000
