/**
 * 三件套共享的类型与目录查询工具：组件之间只通过本模块交换数据，
 * 保证注册面（index.ts）、容器（ModelSeat）与三个控件不互相 import。
 */
import type {
  ModelCatalogModel,
  ModelProviderGroup,
} from '@deepseek-ai/dsh-api-settings-controller/types'
import type { ModelSelection } from '@deepseek-ai/dsh-api-session-controller/types'
import type { ModelDirectoryState } from '@deepseek-ai/dsh-client-ui-model-selection/client'
import type { PropsLocale } from '@deepseek-ai/dsh-client-ui-slots'
import type { SnapshotStore } from '@deepseek-ai/dsh-client-store'
import type { NS } from './locales.js'
import type { SeatOrder } from './order.js'

/** 选择结果：与官方 RemoteResult<void> 结构兼容的最小面。 */
export type SelectOutcome = { ok: true } | { ok: false; error: { message: string } }

/** 会话座位注入面（由 client 入口按会话构造）。 */
export interface ModelSeatInjected {
  /** 该会话是否支持模型选择（子代理会话为 false）。 */
  available: boolean
  /** 与 /model 弹窗共享的会话目录；未知会话为空（此时座椅整体不渲染）。 */
  directory?: SnapshotStore<ModelDirectoryState>
  /** 触发一次目录加载（幂等）。 */
  load: () => void
  /** 提交选择；失败时返回 RemoteResult 且目录已写入 error。 */
  select: (selection: ModelSelection) => Promise<SelectOutcome | undefined>
  /** 切换团队协作；null 表示成功，否则是失败描述。 */
  selectTeamMode: (enabled: boolean) => Promise<string | null>
  /**
   * 三个控件的排列顺序（host 设置；未就绪 / 坏值已归一化为默认序）。
   *
   * 用户层与实现层的**唯一**共享态：座椅按它排三个子控件，配置卡片按它展示
   * 当前提交态，顺序只影响已渲染项（不渲染的控件不占位）。
   */
  order: SnapshotStore<SeatOrder>
}

/**
 * `selectTeamMode` 的哨兵返回值：官方 agent-team 远端面不可用。
 *
 * 此时不是「切换失败」而是「本机没有这个能力」，所以调用方要展示能力缺失文案而不是失败详情。
 */
export const TEAM_UNAVAILABLE = '\u0000agent-teams-unavailable'

/** 文案函数类型（命名空间见 locales.ts）。 */
export type SeatT = PropsLocale<typeof NS>['t']

/** 工具行宽度档位：>=640 wide、420~639 narrow、<420 compact（设计文档 §3.5）。 */
export type SeatTier = 'wide' | 'narrow' | 'compact'

/** 菜单里的可选项：模型 + 它所属的供应商。 */
export interface OptionRow {
  provider: ModelProviderGroup
  model: ModelCatalogModel
}

/** 统计与菜单共用的稳定键：`供应商/模型`。 */
export function optionKey(providerId: string, modelId: string): string {
  return `${providerId}/${modelId}`
}

/** 找到当前选择对应的目录条目（当前模型已从目录消失时返回 undefined）。 */
export function currentModelOf(state: ModelDirectoryState): OptionRow | undefined {
  const selection = state.current
  if (selection === null) return undefined
  for (const provider of state.groups) {
    if (provider.id !== selection.provider) continue
    const model = provider.models.find((candidate) => candidate.id === selection.model)
    if (model !== undefined) return { provider, model }
  }
  return undefined
}

/** 从分组里按 `provider/model` 找回条目。 */
export function findOption(
  groups: readonly ModelProviderGroup[],
  key: string,
): OptionRow | undefined {
  const slash = key.indexOf('/')
  if (slash <= 0) return undefined
  const providerId = key.slice(0, slash)
  const modelId = key.slice(slash + 1)
  const provider = groups.find((candidate) => candidate.id === providerId)
  if (provider === undefined) return undefined
  const model = provider.models.find((candidate) => candidate.id === modelId)
  return model === undefined ? undefined : { provider, model }
}

/** 搜索匹配：模型名、模型 id 或供应商名包含查询串（大小写不敏感）。 */
export function matches(
  provider: ModelProviderGroup,
  model: ModelCatalogModel,
  query: string,
): boolean {
  return (
    model.name.toLowerCase().includes(query) ||
    model.id.toLowerCase().includes(query) ||
    provider.name.toLowerCase().includes(query)
  )
}

/** 一次选择的推理等级：同模型沿用当前等级，换模型用目录声明的默认值。 */
export function effortFor(option: OptionRow, state: ModelDirectoryState): string | undefined {
  const efforts = option.model.reasoning?.efforts ?? []
  if (efforts.length === 0) return undefined
  // 两处可选链之间不保留收窄，先绑定当前选择再比较 provider/model。
  const current = state.current
  const sameModel = current?.provider === option.provider.id && current.model === option.model.id
  const retained = sameModel ? current?.reasoningEffort : undefined
  if (retained !== undefined && efforts.some((effort) => effort.id === retained)) return retained
  const fallback = option.model.reasoning?.defaultEffort
  if (fallback !== undefined && efforts.some((effort) => effort.id === fallback)) return fallback
  return efforts[0]?.id
}

/** 已提交的等级在 efforts 里的下标（非法值回落到 0）。 */
export function effortIndex(
  efforts: readonly { id: string }[],
  valueId: string | undefined,
): number {
  const index = efforts.findIndex((effort) => effort.id === valueId)
  return index < 0 ? 0 : index
}
