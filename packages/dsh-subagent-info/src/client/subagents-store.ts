/**
 * 会话面板里子智能体列表的折叠状态。注册项把它声明为独占 store，所以每个会话各留
 * 一份（面板隐藏再显示也不丢），与官方 section 的行为一致。
 */
import { defineStore, type EngineStoreHandle } from '@deepseek-ai/dsh-client-store'

/** 一个会话的子智能体列表折叠状态。 */
export interface SubagentsSectionState {
  /** 是否展开全部行（false 时只显示前 FOLD_LIMIT 行 + 折叠控制）。 */
  unfolded: boolean
}

/** store 的写动作。 */
type SubagentsSectionActions = {
  unfoldedSet: (draft: SubagentsSectionState, unfolded: boolean) => void
}

/**
 * 声明子智能体 section 的 store。
 * @returns 注册项要声明的 store 句柄。
 */
export function createSubagentsSectionStore(): EngineStoreHandle<
  SubagentsSectionState,
  SubagentsSectionActions
> {
  return defineStore({
    init: (): SubagentsSectionState => ({ unfolded: false }),
    actions: {
      /**
       * 记录用户的选择：显示全部行，或重新折叠。
       * @param d - 草稿状态。
       * @param unfolded - 列表是否展开。
       */
      unfoldedSet: (d, unfolded: boolean) => {
        d.unfolded = unfolded
      },
    },
  })
}
