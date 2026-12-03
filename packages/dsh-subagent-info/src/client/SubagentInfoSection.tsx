/**
 * 会话面板的子智能体 section：自带一棵树、五行的折叠控制与会话级折叠状态，与官方 section
 * 的可见行为一致，只在每行的悬停卡里多一行模型与推理等级。
 *
 * 遮蔽方式：注册到同一个 cell（id: subagents）但用更低的 priority（官方 0，本插件 -20），
 * 槽位按 priority 升序取第一个存活项渲染，于是这里顶替官方 section 而不需要改动官方插件。
 */
import { useCallback, useMemo } from 'react'
import { HoverCardGroup } from '@deepseek-ai/dsh-client-ui-primitives'
import type {
  InjectFace,
  PropsLocale,
  PropsRenderFactories,
  PropsRuntime,
  PropsStore,
} from '@deepseek-ai/dsh-client-ui-slots'
import type { PanelDetailsProps } from './session-panel-slots.js'
import type { UseSessions } from '@deepseek-ai/dsh-client-ui-session/client'
import type { NS } from './locales.js'
import { deriveCatalogs, levelPreparer, sectionOrder, FOLD_LIMIT } from './catalog.js'
import type { ModelLabelStore } from './model-label.js'
import type { createSubagentsSectionStore } from './subagents-store.js'
import { CatalogTree } from './SubagentTree.js'
import type { SubagentCatalogActions, UseSessionStatus } from './SubagentTreeRows.js'
import css from './catalog.module.css'

/** 本 section 注入的业务面：官方目录动作 + 共享模型目录。 */
export interface SubagentInfoInjected extends SubagentCatalogActions {
  /** 共享模型目录，模型行从这里取友好名。 */
  readonly modelLabels: ModelLabelStore
}

/** section 的完整 props。 */
export type SubagentInfoSectionProps = PropsRuntime<'conversation.session.panel.section'> &
  PropsRenderFactories &
  InjectFace<SubagentInfoInjected> &
  PropsStore<ReturnType<typeof createSubagentsSectionStore>> &
  PropsLocale<typeof NS>

/**
 * 从标准会话 hook 里读出每个已持有会话的目录。
 * @param props - 会话列表与状态 hook。
 * @returns 按父会话索引的目录，以及会话列表行。
 */
function useCatalogs({
  useSessions,
  useSessionStatus,
}: {
  readonly useSessions: UseSessions
  readonly useSessionStatus: UseSessionStatus
}) {
  const projections = useSessions((state) => state.projectionsBySession)
  const summaries = useSessions((state) => state.byId)
  const statuses = useSessionStatus((value) => value)
  const catalogs = useMemo(
    () => deriveCatalogs(projections, summaries, statuses),
    [projections, summaries, statuses],
  )
  return { catalogs, summaries }
}

/**
 * 渲染当前会话的子智能体树：运行中的在前，其余按最近活动排序；超过五行的部分由折叠控制收起，
 * 选择按会话保存。没有子智能体且读取未失败时整个 section 不渲染。
 * @param props - 会话 hook、面板所有者值、折叠 store、目录动作、模型目录与文案。
 * @returns section 主体；没有可显示内容时为 null。
 */
export function SubagentInfoSection({
  sessionId,
  dismissOverlay,
  useSessions,
  useSessionStatus,
  useStore,
  actions,
  modelLabels,
  openChild,
  openChildAside,
  prepareCatalog,
  renderFactorySlot,
  t,
}: SubagentInfoSectionProps) {
  const { catalogs, summaries } = useCatalogs({ useSessions, useSessionStatus })
  const catalog = catalogs[sessionId]
  const unfolded = useStore((state) => state.unfolded)
  const prepareLevel = useMemo(() => levelPreparer(prepareCatalog), [prepareCatalog])
  const panelDetails = useCallback(
    (details: PanelDetailsProps) =>
      renderFactorySlot('conversation.session.panel.details', details),
    [renderFactorySlot],
  )
  const ordered = useMemo(
    () => (catalog === undefined ? undefined : sectionOrder(catalog.entries, summaries)),
    [catalog, summaries],
  )
  // 折叠控制自己占一行，所以要多留一行才值得折叠。
  const foldable = ordered !== undefined && ordered.length > FOLD_LIMIT + 1
  const shown = useMemo(
    () =>
      catalog === undefined || ordered === undefined
        ? undefined
        : { ...catalog, entries: foldable && !unfolded ? ordered.slice(0, FOLD_LIMIT) : ordered },
    [catalog, ordered, foldable, unfolded],
  )
  if (shown === undefined || (shown.state !== 'error' && shown.entries.length === 0)) return null
  const label = unfolded
    ? t('list.less')
    : t('list.more', { count: (ordered?.length ?? 0) - FOLD_LIMIT })
  return (
    <div className={css.sectionBody} data-subagents-section="">
      {/* 在行之间移动时直接换悬停卡，不需要再停留一次。 */}
      <HoverCardGroup>
        <CatalogTree
          rootSessionId={sessionId}
          catalog={shown}
          catalogs={catalogs}
          summaries={summaries}
          modelLabels={modelLabels}
          openChild={openChild}
          openChildAside={openChildAside}
          prepareLevel={prepareLevel}
          onOpened={dismissOverlay}
          panelDetails={panelDetails}
          t={t}
        />
      </HoverCardGroup>
      {foldable &&
        renderFactorySlot('conversation.session.panel.fold', {
          expanded: unfolded,
          label,
          name: t('list.foldName', { label }),
          onToggle: () => {
            actions.unfoldedSet(!unfolded)
          },
        })}
    </div>
  )
}
