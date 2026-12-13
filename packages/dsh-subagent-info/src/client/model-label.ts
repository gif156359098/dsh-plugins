/**
 * 子智能体的「模型名 · 推理等级」文案：把会话投影里的 `modelSelection` 与 Host 的模型
 * 目录（`ctx.remote.session.modelCatalog()`）合成为一段人类可读文本。
 *
 * 纯函数部分（selectionOf / modelNameOf / effortNameOf / modelLineOf）不依赖 React，
 * 便于单测；目录读取包成一个快照 store，组件用 useSyncExternalStore 订阅，
 * 目录晚到时界面自动从原始 id 升级为友好名。
 */
import type {
  ModelCatalog,
  ModelProviderGroup,
} from '@deepseek-ai/dsh-api-settings-controller/types'
import type { ModelSelection } from '@deepseek-ai/dsh-api-session-controller/types'

/** 共享模型目录的生命周期。 */
export type ModelLabelStatus = 'idle' | 'loading' | 'ready' | 'error'

/** 目录快照：只保留渲染模型文案需要的部分。 */
export interface ModelLabelIndex {
  readonly status: ModelLabelStatus
  readonly groups: readonly ModelProviderGroup[]
  readonly error: string | null
}

/** 尚未加载目录时的快照（稳定引用，供 useSyncExternalStore 直接返回）。 */
export const EMPTY_MODEL_LABELS: ModelLabelIndex = { status: 'idle', groups: [], error: null }

/** 一个会话持久化的模型选择投影的形状（`projectionValues.modelSelection`）。 */
export interface ModelSelectionProjectionLike {
  /** 最近一次实际使用的选择。 */
  readonly lastUsed?: ModelSelection | null
  /** 当前的、下一次提交将使用的选择。 */
  readonly next?: ModelSelection | null
}

/** 一个模型条目相对目录的元数据。 */
export interface ModelEntry {
  /** 供应商显示名。 */
  readonly providerName: string
  /** 模型显示名。 */
  readonly name: string
  /** 推理等级元数据；模型不支持推理等级时缺失。 */
  readonly reasoning:
    | {
        readonly defaultEffort?: string
        readonly efforts: readonly { readonly id: string; readonly name: string }[]
      }
    | undefined
}

function usable(selection: ModelSelection | null | undefined): ModelSelection | undefined {
  // provider 与 model 都非空才算数：空 model 是「未选择」的占位，不是一条可展示的选择。
  return selection !== null &&
    selection !== undefined &&
    selection.model !== '' &&
    selection.provider !== ''
    ? selection
    : undefined
}

/**
 * 从一条会话的 `modelSelection` 投影里读出要展示的选择。
 *
 * 官方模型座展示的是 `next`（当前选择 / 下一次提交将使用的选择），`lastUsed` 只是
 * 最近一次落地的记录；子智能体跑过一次后两者通常相同，但新建或刚切换时只有 `next`。
 * @param value - `projectionValues.modelSelection`（可能缺失或为任意形状）。
 * @returns 可展示的选择；没有有效选择时 undefined。
 */
export function selectionOf(value: unknown): ModelSelection | undefined {
  if (value === null || typeof value !== 'object') return undefined
  const projection = value as ModelSelectionProjectionLike
  return usable(projection.next) ?? usable(projection.lastUsed)
}

/**
 * 在目录里查一条选择对应的模型条目。
 * @param index - 模型目录快照。
 * @param selection - 要展示的选择。
 * @returns 命中的条目；目录未加载或该模型已下线时 undefined。
 */
export function modelEntryOf(
  index: ModelLabelIndex,
  selection: ModelSelection,
): ModelEntry | undefined {
  const group = index.groups.find((candidate) => candidate.id === selection.provider)
  const model = group?.models.find((candidate) => candidate.id === selection.model)
  if (group === undefined || model === undefined) return undefined
  return {
    providerName: group.name,
    name: model.name,
    reasoning:
      model.reasoning === undefined || model.reasoning === null
        ? undefined
        : {
            ...(model.reasoning.defaultEffort === undefined
              ? {}
              : { defaultEffort: model.reasoning.defaultEffort }),
            efforts: model.reasoning.efforts ?? [],
          },
  }
}

/**
 * 模型的显示名。
 * @param index - 模型目录快照。
 * @param selection - 要展示的选择。
 * @returns 目录里的显示名；目录未就绪时退回原始 model id（不显示成空白，用户至少能认出来）。
 */
export function modelNameOf(
  index: ModelLabelIndex,
  selection: ModelSelection | undefined,
): string | undefined {
  if (selection === undefined) return undefined
  return modelEntryOf(index, selection)?.name ?? selection.model
}

/**
 * 推理等级的显示名。
 * @param index - 模型目录快照。
 * @param selection - 要展示的选择。
 * @returns 等级显示名；未显式指定时用目录的 defaultEffort，仍然没有就 undefined。
 */
export function effortNameOf(
  index: ModelLabelIndex,
  selection: ModelSelection | undefined,
): string | undefined {
  if (selection === undefined) return undefined
  const entry = modelEntryOf(index, selection)
  const effort = selection.reasoningEffort ?? entry?.reasoning?.defaultEffort
  if (effort === undefined || effort === '') return undefined
  return entry?.reasoning?.efforts.find((level) => level.id === effort)?.name ?? effort
}

/**
 * 拼出「模型名 · 推理等级」。
 * @param index - 模型目录快照。
 * @param value - `projectionValues.modelSelection` 或一条 `ModelSelection`。
 * @returns 该行文案；没有可展示的选择时 undefined（调用方据此不渲染这一行）。
 */
export function modelLineOf(index: ModelLabelIndex, value: unknown): string | undefined {
  const selection = selectionOf(value)
  if (selection === undefined) return undefined
  const model = modelNameOf(index, selection)
  if (model === undefined) return undefined
  const effort = effortNameOf(index, selection)
  return effort === undefined ? model : `${model} · ${effort}`
}

/** 只读目录快照 + 加载入口，交给组件用 useSyncExternalStore 订阅。 */
export interface ModelLabelStore {
  /** 订阅快照变化。 */
  readonly subscribe: (listener: () => void) => () => void
  /** 当前快照（同一状态必须返回同一引用）。 */
  readonly getSnapshot: () => ModelLabelIndex
  /** 首次挂载时触发一次加载；已加载、加载中或已失败时不再重复。 */
  readonly ensure: () => void
}

/**
 * 建立一个共享的模型目录 store。
 * @param loadCatalog - 读取一次 Host 模型目录的函数（失败时 reject）。
 * @returns 快照 store。
 */
export function createModelLabelStore(loadCatalog: () => Promise<ModelCatalog>): ModelLabelStore {
  let snapshot = EMPTY_MODEL_LABELS
  const listeners = new Set<() => void>()
  let inflight: Promise<void> | undefined

  const publish = (next: ModelLabelIndex): void => {
    snapshot = next
    for (const listener of [...listeners]) listener()
  }

  return {
    subscribe: (listener) => {
      listeners.add(listener)
      return () => {
        listeners.delete(listener)
      }
    },
    getSnapshot: () => snapshot,
    ensure: () => {
      if (snapshot.status !== 'idle' || inflight !== undefined) return
      publish({ status: 'loading', groups: snapshot.groups, error: null })
      inflight = loadCatalog()
        .then((catalog) => {
          publish({ status: 'ready', groups: catalog.groups, error: null })
        })
        .catch((error: unknown) => {
          // 目录读不到时不阻塞界面：文案退回原始 id，下一次挂载会重试（status 回到 idle 前不重试）。
          publish({
            status: 'error',
            groups: [],
            error: error instanceof Error ? error.message : String(error),
          })
        })
        .finally(() => {
          inflight = undefined
        })
    },
  }
}
