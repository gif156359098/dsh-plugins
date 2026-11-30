/**
 * 模型目录读取：把 Host 侧「provider → 可用模型」读成一张表，供全局同步与差异对比使用。
 *
 * 数据源是官方 `ctx.llm`：`listProviders()` 给出已注册路由，`listModels(provider)` 给出该路由
 * 的模型目录（GUI 选择器认这份目录）。任何一步失败都 fail-soft 返回空表，绝不让插件崩。
 */
import type { AllowedModelRoute } from './inject-engine.js'

/** 一个 provider 路由的模型目录（保持官方顺序）。 */
export interface ProviderCatalog {
  provider: string
  name: string
  models: string[]
}

export interface CatalogSnapshot {
  /** 按 provider 声明顺序排列的目录。 */
  providers: ProviderCatalog[]
  /** 目录展开成 route 列表（provider 外层、模型内层，均保持官方顺序）。 */
  routes: AllowedModelRoute[]
  /** 读取是否成功；false 表示 llm 服务缺失或全部读取失败。 */
  ok: boolean
}

interface LlmLike {
  listProviders?(): unknown
  listModels?(provider: string): Promise<unknown>
}

function asRecord(value: unknown): Record<string, unknown> | undefined {
  return value !== null && typeof value === 'object'
    ? (value as Record<string, unknown>)
    : undefined
}

/**
 * 读取一次完整模型目录。
 * @param llm - `ctx.get('llm')` 的结果，可为 undefined。
 * @returns 目录快照；失败时 providers/routes 为空且 ok=false。
 */
export async function readCatalog(llm: unknown): Promise<CatalogSnapshot> {
  const empty: CatalogSnapshot = { providers: [], routes: [], ok: false }
  const service = asRecord(llm) as LlmLike | undefined
  if (!service || typeof service.listProviders !== 'function') return empty
  if (typeof service.listModels !== 'function') return empty

  let rawProviders: unknown
  try {
    rawProviders = service.listProviders()
  } catch {
    return empty
  }
  if (!Array.isArray(rawProviders)) return empty

  const providers: ProviderCatalog[] = []
  const routes: AllowedModelRoute[] = []
  for (const raw of rawProviders) {
    const info = asRecord(raw)
    const provider = info?.id
    if (typeof provider !== 'string' || provider.length === 0) continue
    const name = typeof info?.name === 'string' && info.name.length > 0 ? info.name : provider
    let models: unknown
    try {
      models = await service.listModels(provider)
    } catch {
      // 单个 provider 读目录失败：跳过它，其余照常。
      continue
    }
    if (!Array.isArray(models)) continue
    const ids: string[] = []
    for (const entry of models) {
      const model = asRecord(entry)
      const id = model?.id
      if (typeof id !== 'string' || id.length === 0) continue
      if (ids.includes(id)) continue
      ids.push(id)
      routes.push({ provider, model: id })
    }
    providers.push({ provider, name, models: ids })
  }
  return { providers, routes, ok: providers.length > 0 }
}

/** 目录 route 数组 → provider 存在性表（用于剔除失效 route）。 */
export function providerIndex(catalog: CatalogSnapshot): Map<string, Set<string>> {
  const map = new Map<string, Set<string>>()
  for (const entry of catalog.providers) map.set(entry.provider, new Set(entry.models))
  return map
}
