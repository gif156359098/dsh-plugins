/**
 * 模型工具行容器：把官方的「模型 / 推理等级 / 团队协作」三段式下拉拆成
 * composer 工具行上的三个独立控件（模型菜单 + 等级滑块 + 团队开关）。
 *
 * 数据面完全复用官方的 ModelDirectory（与 /model 弹窗共享同一份会话状态）：
 * 模型列表、当前选择、切换都在官方 store 上读写；「常用 / 最近」由本机
 * localStorage 记账推出（见 usage.ts），不写回宿主。
 *
 * 本文件只做三件事：订阅目录 store、按视口宽度算退化档位、把注入面分发给子控件。
 * 子控件各自持有局部交互状态（面板开合、拖动预览、确认弹窗），互不阻塞。
 */
import { useCallback, useEffect, useState, useSyncExternalStore, type ReactNode } from 'react'
import type { ModelDirectoryState } from '@deepseek-ai/dsh-client-ui-model-selection/client'
import type { PropsLocale, PropsRuntime } from '@deepseek-ai/dsh-client-ui-slots'
import type { SnapshotStore } from '@deepseek-ai/dsh-client-store'
import type { NS } from './locales.js'
import type { ModelSeatInjected, SeatTier, SelectOutcome } from './types.js'
import { currentModelOf } from './types.js'
import { orderKey, type SeatItem, type SeatOrder } from './order.js'
import { ModelMenu } from './ModelMenu.js'
import { EffortSlider } from './EffortSlider.js'
import { TeamSwitch } from './TeamSwitch.js'
import css from './seat.module.css'

export type { ModelSeatInjected, SelectOutcome } from './types.js'

/** 官方团队协作投影（键名由 dsh-client-ui-agent-team 提供）。 */
interface AgentTeamProjection {
  enabled: boolean
}

/** 官方模型选择投影（lastUsed 用于停用团队协作前的二次确认）。 */
interface ModelSelectionProjection {
  lastUsed: string | null
}

/** 组件完整属性。 */
export type ModelSeatProps = PropsRuntime<'conversation.input.model'> &
  PropsLocale<typeof NS> &
  ModelSeatInjected

/** 视口宽度 → 退化档位（设计文档 §3.5：640 / 420 两档）。 */
function tierOf(width: number): SeatTier {
  if (width < 420) return 'compact'
  if (width < 640) return 'narrow'
  return 'wide'
}

/** 订阅视口宽度；用 resize 而不是 CSS 媒体查询，是因为退化要改的 DOM 结构（不只是样式）。 */
function useSeatTier(): SeatTier {
  const [tier, setTier] = useState<SeatTier>(() => tierOf(window.innerWidth))
  useEffect(() => {
    const update = () => setTier(tierOf(window.innerWidth))
    update()
    window.addEventListener('resize', update)
    return () => window.removeEventListener('resize', update)
  }, [])
  return tier
}

/**
 * 三件套容器：模型菜单 + 推理等级滑块 + 团队协作开关。
 * @param props - 会话运行时 props、本地化函数与座位注入面。
 */
export function ModelSeat(props: ModelSeatProps) {
  const { available, directory } = props
  if (!available || directory === undefined) return null
  return <ModelSeatConnected {...props} directory={directory} />
}

/** 连上目录 store 的座椅；未知会话在上层已挡掉，这里 directory 一定存在。 */
function ModelSeatConnected(
  props: ModelSeatProps & { directory: SnapshotStore<ModelDirectoryState> },
) {
  const { directory, order, load, select, selectTeamMode, t, useProjection } = props
  const state = useSyncExternalStore(
    (listen) => directory.subscribe(listen),
    () => directory.getSnapshot(),
  )
  // 顺序由配置中心（host 设置）驱动：订阅独立的 order store，改序不必重拉模型目录。
  const seatOrder = useSyncExternalStore(
    (listen) => order.subscribe(listen),
    () => order.getSnapshot(),
  )
  const loadModels = useCallback(() => {
    if (state.status === 'idle' || state.status === 'error') load()
  }, [state.status, load])
  useEffect(() => {
    loadModels()
  }, [loadModels])
  const tier = useSeatTier()
  // 两个投影都无条件读取（hooks 顺序稳定）；能力缺失时投影为 undefined。
  const mode = (useProjection as (key: 'agentTeam') => AgentTeamProjection | undefined)('agentTeam')
  const selection = (
    useProjection as (key: 'modelSelection') => ModelSelectionProjection | undefined
  )('modelSelection')
  return (
    <ModelSeatView
      state={state}
      order={seatOrder}
      locked={props.locked}
      tier={tier}
      load={loadModels}
      select={select}
      selectTeamMode={selectTeamMode}
      teamEnabled={mode?.enabled}
      selectionRecorded={selection?.lastUsed !== null && selection?.lastUsed !== undefined}
      t={t}
    />
  )
}

/** 只负责排布三个控件；各自的数据与状态由子控件自己管。 */
function ModelSeatView({
  state,
  order,
  locked,
  tier,
  load,
  select,
  selectTeamMode,
  teamEnabled,
  selectionRecorded,
  t,
}: {
  state: ModelDirectoryState
  order: SeatOrder
  locked: boolean
  tier: SeatTier
  load: () => void
  select: ModelSeatInjected['select']
  selectTeamMode: ModelSeatInjected['selectTeamMode']
  teamEnabled: boolean | undefined
  selectionRecorded: boolean
  t: PropsLocale<typeof NS>['t']
}) {
  const current = currentModelOf(state)
  const efforts = current?.model.reasoning?.efforts ?? []
  const effortId =
    state.current?.reasoningEffort ?? current?.model.reasoning?.defaultEffort ?? efforts[0]?.id
  const commitEffort = useCallback(
    async (effort: { id: string }): Promise<SelectOutcome | undefined> => {
      if (state.current === null) return undefined
      return select({
        provider: state.current.provider,
        model: state.current.model,
        reasoningEffort: effort.id,
      })
    },
    [select, state.current],
  )
  // 每个控件先造好（无能力 / 单档位时是 null），再按用户顺序拼装：
  // 顺序只影响**已渲染项**的相对次序，不留空位、也不改变各自的渲染条件。
  const items: Record<SeatItem, ReactNode> = {
    model: (
      <ModelMenu
        key="model"
        state={state}
        current={current}
        locked={locked}
        tier={tier}
        load={load}
        select={select}
        t={t}
      />
    ),
    effort:
      efforts.length > 1 ? (
        <EffortSlider
          key="effort"
          efforts={efforts}
          valueId={effortId}
          locked={locked}
          tier={tier}
          commit={commitEffort}
          t={t}
        />
      ) : null,
    team: (
      <TeamSwitch
        key="team"
        enabled={teamEnabled}
        selectionRecorded={selectionRecorded}
        locked={locked}
        tier={tier}
        selectTeamMode={selectTeamMode}
        t={t}
      />
    ),
  }
  return (
    <div
      className={css.seat}
      data-dsh-model-seat=""
      data-seat-tier={tier}
      // 稳定 DOM 契约（探针与排障用）：当前生效的排列，默认序是 model,effort,team。
      data-seat-order={orderKey(order)}
    >
      {order.map((item) => items[item])}
    </div>
  )
}
