import z from '@deepseek-ai/schemastery'
import type {} from '@deepseek-ai/dsh-settings'

/** 设置命名空间（设置中心「记忆中心」页与 host 共享）。 */
export const NS = 'memsearch'

/** dsh-model 摘要 LLM 调用默认总尝试次数（含首次）；配置中心 summarizeMaxAttempts 的默认值。 */
export const MAX_SUMMARIZE_ATTEMPTS = 3

/**
 * 记忆中心配置 schema：capture/inject/summarize 总开关 + summarizeMode。
 * summarizeMode 含旧值（auto / dsh-headless / custom-llm）仅为兼容读取，
 * 有效值统一走 normalizeSummarizeMode 归一化（见下）。
 */
export const Config = z.object({
  captureEnabled: z.boolean().default(true),
  injectEnabled: z.boolean().default(true),
  summarizeEnabled: z.boolean().default(true),
  summarizeMode: z
    .union([
      'memsearch-local',
      'dsh-default',
      'dsh-model',
      // 旧值（兼容读取；归一化为新枚举，不写入新配置）
      'auto',
      'dsh-headless',
      'custom-llm',
    ])
    .default('dsh-default'),
  /** dsh-model 时的 provider 路由（如 deepseek-official）；其余模式忽略。 */
  summarizeProvider: z.string().default(''),
  /** dsh-model 时的模型 id（如 deepseek-v4-pro）；其余模式忽略。 */
  summarizeModel: z.string().default(''),
  /**
   * dsh-model 直连时传给 llm.stream 的推理档位 id（必须是所选模型元数据声明的
   * efforts 之一）；空串 = 不传参，跟随模型/adapter 默认档位。
   */
  summarizeReasoningEffort: z.string().default(''),
  /** dsh-model 摘要 LLM 调用总尝试次数（含首次，1~10）；仅 dsh-model 直连路径生效。 */
  // schemastery 无 .int()：范围约束 1~10（整数性由设置 UI 输入与运行期 clamp 保证）。
  summarizeMaxAttempts: z.number().min(1).max(10).default(MAX_SUMMARIZE_ATTEMPTS),
})

/** 解析后的配置形态（schemastery 3.18.1 无 z.infer，结构镜像 Config）。 */
export interface MemsearchConfig {
  captureEnabled: boolean
  injectEnabled: boolean
  summarizeEnabled: boolean
  summarizeMode: SummarizeMode
  summarizeProvider: string
  summarizeModel: string
  summarizeReasoningEffort: string
  summarizeMaxAttempts: number
}

/** 有效摘要后端：memsearch 本地 LLM / 跟随 DSH 默认模型 / 显式 DSH 模型。 */
export const SUMMARIZE_MODES = ['memsearch-local', 'dsh-default', 'dsh-model'] as const
export type SummarizeMode = (typeof SUMMARIZE_MODES)[number]

/** 旧值（v0.1.x 时代）→ 新枚举的归一化映射；未知值一律落 dsh-default。 */
const LEGACY_MODE_MAP: Record<string, SummarizeMode> = {
  auto: 'dsh-default',
  'dsh-headless': 'dsh-default',
  'custom-llm': 'memsearch-local',
}

/** 归一化 summarizeMode：旧值映射新枚举、未知值回退 dsh-default。 */
export function normalizeSummarizeMode(raw: unknown): SummarizeMode {
  if (typeof raw === 'string') {
    if ((SUMMARIZE_MODES as readonly string[]).includes(raw)) return raw as SummarizeMode
    const mapped = LEGACY_MODE_MAP[raw]
    if (mapped) return mapped
  }
  return 'dsh-default'
}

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
