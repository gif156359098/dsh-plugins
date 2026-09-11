import { canonicalDays, parseDays, parsePeakWindows, type PriceRule } from './pricing'

/** 反引号字符（避免在源码里裸写 ``` 造成转义混淆）。 */
const TICK = String.fromCharCode(96)
const FENCE = TICK.repeat(3)

/**
 * AI 同步价格表管线（纯逻辑，与 dsh-turn-status 的 generate.ts 同构）：
 * 联网检索（deps.search）→ LLM 生成 JSON 规则数组（deps.complete）→
 * 解析校验 → 规范化 PriceRule[] + 来源。
 *
 * 数据源预选（search-algorithm.ts）：点击时算法选择最佳搜索源——exa/MCP
 * 直连优先（通用搜索类 MCP 识别，不硬编码 exa），官方 ctx.web 兜底。
 * search 依赖由 wiring 装配层注入（预选结果或 ctx.web），管线本身不感知
 * 数据源类型；syncFallback 标记由装配层在非官方 web search 路径置位。
 */

export interface SyncPriceSource {
  url: string
  title?: string
}

export interface SyncPriceRequest {
  /** 优先检索的模型名列表（host 默认从 ledger + 现有价格表收集；客户端可覆盖）。 */
  models?: string[]
}

export interface SyncPriceResult {
  prices: PriceRule[]
  sources: SyncPriceSource[]
  /** true = 通过子代理回退路径生成（官方 web search 不可用时降级）。 */
  syncFallback?: boolean
  /** 本次优先检索的模型清单（去重去空白）；空数组 = 未指定，按主流组合检索。 */
  requested?: string[]
  /**
   * 清单里**没有产出任何价格规则**的模型（按 id 精确匹配，与实际计价的匹配
   * 口径一致）。弹窗据此提示"未检索到、已跳过"——清单外的模型（聚合页带来的
   * 其他厂商）不算跳过。
   */
  skipped?: string[]
}

export type SyncPriceErrorCode =
  | 'bad-request'
  | 'search-failed'
  | 'generation-failed'
  | 'parse-failed'
  | 'web-unavailable'
  | 'llm-unavailable'
  | 'internal'

export interface SyncPriceError {
  code: SyncPriceErrorCode
  message: string
}

export type SyncPriceOutcome =
  { ok: true; value: SyncPriceResult } | { ok: false; error: SyncPriceError }

export interface SyncPriceDeps {
  search(
    query: string,
  ): Promise<{ sources: readonly { url: string; title?: string; snippet?: string }[] }>
  complete(system: string, user: string): Promise<string>
}

export interface SyncPriceRoutes {
  syncPrices(req: SyncPriceRequest): Promise<SyncPriceOutcome>
}

export const SEARCH_MAX_RESULTS = 8
export const MAX_PRICE_RULES = 60
export const MAX_MODELS = 20

/** 构建检索查询：优先模型清单（最多 MAX_MODELS），缺省常见主流模型组合。 */
export function queryForModels(models: readonly string[]): string {
  const list = models.length > 0 ? models.slice(0, MAX_MODELS) : []
  const head = '大模型 API 官方定价 每百万 tokens 人民币 价格表 2026'
  const tail = list.length > 0 ? ' ' + [...list].join(' ') : ' DeepSeek GLM GPT Claude Kimi Qwen'
  return head + tail
}

// 模型输出 → JSON 规则数组（容忍 ```json 代码围栏）；脏条目被过滤，全非法 → null。
export function parsePriceJson(output: string): PriceRule[] | null {
  const trimmed = output.trim()
  let candidate = trimmed
  const fenced = new RegExp('^' + FENCE + '(?:json)?\\s*([\\s\\S]*?)\\s*' + FENCE + '$').exec(
    trimmed,
  )
  if (fenced !== null) candidate = fenced[1].trim()
  let parsed: unknown
  try {
    parsed = JSON.parse(candidate)
  } catch {
    return null
  }
  if (!Array.isArray(parsed)) return null
  const rules: PriceRule[] = []
  for (const item of parsed) {
    if (!(typeof item === 'object' && item !== null)) continue
    const r = item as Record<string, unknown>
    if (typeof r.model !== 'string' || r.model.trim().length < 2) continue
    if (typeof r.days !== 'string') continue
    const dm = parseDays(r.days)
    if (dm === null) continue
    const hours = parseHoursField(r.hours)
    if (hours === undefined) continue
    const nums = [r.hit, r.miss, r.out]
    if (nums.some((n) => typeof n !== 'number' || !Number.isFinite(n) || n < 0)) continue
    rules.push({
      provider: '',
      model: r.model.trim(),
      days: canonicalDays(dm),
      hours,
      hit: r.hit as number,
      miss: r.miss as number,
      out: r.out as number,
    })
    if (rules.length >= MAX_PRICE_RULES) break
  }
  return rules.length > 0 ? rules : null
}

/**
 * hours 字段宽容解析；返回 undefined = 丢弃该条规则。
 *
 * - `null` / 缺失 / 空串 → 全天（`''`）：LLM 常把「全天」写成 null 或干脆省略
 *   字段，旧实现按「hours 必须是字符串」把整条规则静默丢弃——这是价格表生成后
 *   丢模型的第二个来源（2026-09）。
 * - `9:00-12:00`、中文冒号 `9：00-12：00` → 归一化为整点区间 `9-12`。
 * - 其余写法仍按 {@link parsePeakWindows} 严格校验，无法解析一律丢弃。
 */
function parseHoursField(raw: unknown): string | undefined {
  if (raw === null || raw === undefined) return ''
  if (typeof raw !== 'string') return undefined
  const trimmed = raw.trim()
  if (trimmed === '') return ''
  const normalized = trimmed
    .replace(/：/g, ':')
    .replace(/(\d{1,2}):\d{2}/g, '$1')
    .replace(/\s+/g, '')
  if (normalized === '' || parsePeakWindows(normalized) === null) return undefined
  return canonicalizeHours(normalized)
}

function canonicalizeHours(text: string): string {
  const windows = parsePeakWindows(text)
  if (windows === null) return text
  const sorted = [...windows].sort((a, b) => a[0] - b[0])
  return sorted.map(([s, e]) => s + '-' + e).join(',')
}

function systemPrompt(): string {
  return (
    '你是 AI 大模型 API 定价助手。根据用户提供的网络检索资料，生成模型价格表。' +
    '要求：1. 只输出一个 JSON 数组，不要输出任何其他内容或解释；' +
    '2. 每个元素是一个价格规则对象：{"model": 模型名, "days": 星期标记, "hours": 时段, "hit": 缓存命中输入价, "miss": 未命中输入价, "out": 输出价}；' +
    '3. 价格单位统一为人民币元/每百万 tokens；若官方价格以美元计价，按 1 美元 ≈ 7.2 人民币换算；' +
    '4. days 取值：daily（每天）、weekday（周一~周五）、weekend（周六~周日）、mon、tue、wed、thu、fri、sat、sun 或范围/逗号组合（如 mon-fri、sat-sun、mon,tue,fri）；' +
    '5. hours：为空字符串表示该规则全天适用；需要时段时用 9-12,14-18 这类小时区间（如 DeepSeek 官方：weekday 9-12,14-18 高峰价 + daily 全天闲时价两条规则）；' +
    '6. 全天价格一致的模型（如 GLM、GPT 的常见价）输出一条 days=daily、hours="" 的规则即可；' +
    '7. 数值必须是非负数；优先采用检索资料中真实出现的官方价格，无法确认的模型宁可省略，不要编造价格；' +
    '8. 每个模型一行，同一模型可有多种时间规则；' +
    '9. model 字段必须与用户清单中给出的模型名完全一致（含大小写与连字符），不要改写成官方展示名；清单中的模型只要检索资料里有价格就输出规则，找不到才省略。'
  )
}

function buildUserMessage(
  models: readonly string[],
  sources: readonly { url: string; title?: string; snippet?: string }[],
): string {
  const modelLine =
    models.length > 0
      ? '请优先检索并整理以下模型的 API 价格（找不到的模型可省略）：' + [...models].join('、')
      : '请整理检索资料中出现的主流模型 API 价格表。'
  const lines = sources.map(
    (s, i) =>
      i +
      1 +
      '. 标题：' +
      (s.title ?? '（无标题）') +
      '\n   摘要：' +
      (s.snippet ?? '') +
      '\n   URL：' +
      s.url,
  )
  return modelLine + '\n\n请根据以下网络检索资料生成价格表：\n\n' + lines.join('\n')
}

/** 清单规范化：去重、去空白（requested/skipped 与实际检索清单口径一致）。 */
function normalizeRequested(models: readonly string[]): string[] {
  const out: string[] = []
  const seen = new Set<string>()
  for (const model of models) {
    if (typeof model !== 'string') continue
    const trimmed = model.trim()
    if (trimmed === '' || seen.has(trimmed)) continue
    seen.add(trimmed)
    out.push(trimmed)
  }
  return out
}

/** 清单里没产出任何规则的模型（id 精确匹配，同 matchPriceAt 的匹配口径）。 */
function skippedModels(requested: readonly string[], prices: readonly PriceRule[]): string[] {
  if (requested.length === 0) return []
  const covered = new Set(prices.map((p) => p.model))
  return requested.filter((model) => !covered.has(model))
}

/** 管线主入口：校验 → 检索 → 生成 → 解析。 */
export async function syncPrices(
  deps: SyncPriceDeps,
  request: SyncPriceRequest,
): Promise<SyncPriceOutcome> {
  const models = Array.isArray(request.models) ? request.models : []
  if (models.some((m) => typeof m !== 'string')) {
    return { ok: false, error: { code: 'bad-request', message: 'models must be strings' } }
  }

  let sources: readonly { url: string; title?: string; snippet?: string }[]
  try {
    sources = (await deps.search(queryForModels(models))).sources
  } catch (err) {
    return {
      ok: false,
      error: { code: 'search-failed', message: err instanceof Error ? err.message : String(err) },
    }
  }
  if (sources.length === 0) {
    return { ok: false, error: { code: 'search-failed', message: 'no search results' } }
  }

  let output: string
  try {
    output = await deps.complete(systemPrompt(), buildUserMessage(models, sources))
  } catch (err) {
    return {
      ok: false,
      error: {
        code: 'generation-failed',
        message: err instanceof Error ? err.message : String(err),
      },
    }
  }
  if (output.trim() === '') {
    return { ok: false, error: { code: 'generation-failed', message: 'empty model output' } }
  }

  const prices = parsePriceJson(output)
  if (prices === null) {
    return {
      ok: false,
      error: { code: 'parse-failed', message: 'model output is not a valid price rule array' },
    }
  }
  const requested = normalizeRequested(models)
  return {
    ok: true,
    value: {
      prices,
      sources: sources.map((s) => ({ url: s.url, title: s.title })),
      requested,
      skipped: skippedModels(requested, prices),
    },
  }
}
