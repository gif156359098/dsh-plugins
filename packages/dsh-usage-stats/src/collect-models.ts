import { MAX_MODELS } from './sync-prices'

/**
 * 价格表生成用的模型清单（AI 同步的「优先检索」列表）。
 *
 * 来源按优先级合并（去重保序）：
 * 1. **DSH 模型库**（ctx.llm = llm service 的 listProviders/listModels）——
 *    用户配置的全部 provider/model，含**从未使用过**、账本里没有记录的模型。
 *    此前清单只取账本 + 旧价格表，模型库里配了却没跑过的模型完全缺席
 *    （2026-09 实测：模型库 10 个模型只有 5 个进清单，qwen-max/qwen-plus/
 *    qwen3.8-27b 等连搜索词都没有）。
 * 2. 账本中实际用过的模型（可能含已从模型库移除的历史模型）。
 * 3. 现有价格表已配置的模型。
 *
 * 任一来源失败都静默降级，绝不阻断同步。
 */

/** DSH 模型库（ctx.llm 的窄化面）：provider 路由 + 各路由模型。 */
export interface ModelLibraryLike {
  listProviders(): readonly { id: string }[]
  listModels(provider: string): Promise<readonly { id: string }[]>
}

export interface CollectModelsDeps {
  /** 模型库；服务缺席（未装载 llm）时跳过该来源。 */
  library?: ModelLibraryLike | undefined
  /** 账本中实际用过的模型名；抛错时忽略该来源。 */
  ledgerModels?: () => Promise<readonly string[]>
  /** 现有价格表已配置的模型名。 */
  priceModels?: () => readonly string[]
  /** 清单上限（默认与检索 query 的模型数上限一致）。 */
  limit?: number
}

/** 合并模型库 + 账本 + 价格表的模型名（去重、保序、限量）。 */
export async function collectModelNames(deps: CollectModelsDeps): Promise<string[]> {
  const limit = deps.limit ?? MAX_MODELS
  const seen = new Set<string>()
  const add = (name: unknown): void => {
    if (typeof name !== 'string') return
    const trimmed = name.trim()
    if (trimmed.length > 0) seen.add(trimmed)
  }

  if (deps.library !== undefined) {
    try {
      for (const provider of deps.library.listProviders()) {
        try {
          for (const model of await deps.library.listModels(provider.id)) add(model.id)
        } catch {
          /* 单个 provider 查询失败不影响其他来源 */
        }
      }
    } catch {
      /* 模型库服务异常：回退账本 + 价格表 */
    }
  }

  if (deps.ledgerModels !== undefined) {
    try {
      for (const name of await deps.ledgerModels()) add(name)
    } catch {
      /* 账本读取失败不阻断同步 */
    }
  }

  if (deps.priceModels !== undefined) {
    for (const name of deps.priceModels()) add(name)
  }

  return [...seen].slice(0, limit)
}
