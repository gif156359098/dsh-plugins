/**
 * 子智能体目录树的容器：可展开分支、方向键在行间移动焦点，以及（面板里的）每行悬停卡。
 * 行为逐条对齐官方 CatalogTree：展开先读该层，收起时连后代一起收起。
 */
import { useEffect, useRef, useState, useSyncExternalStore, type KeyboardEvent } from 'react'
import type { SessionId } from '@deepseek-ai/dsh-session/types'
import type { SubagentAddress } from '@deepseek-ai/dsh-subagent/client'
import {
  treeItems,
  type Catalogs,
  type SubagentCatalogSnapshot,
  type Summaries,
  type Translate,
} from './catalog.js'
import type { ModelLabelStore } from './model-label.js'
import { CatalogRows, type PanelDetailsRenderer } from './SubagentTreeRows.js'

/** 一棵子智能体树。 */
export interface CatalogTreeProps {
  /** 树根所属的会话。 */
  readonly rootSessionId: SessionId
  /** 树中高亮的下级会话。 */
  readonly currentSessionId?: SessionId | undefined
  readonly catalog: SubagentCatalogSnapshot
  readonly catalogs: Catalogs
  readonly summaries: Summaries
  /** 共享模型目录（模型行从这里取友好名）。 */
  readonly modelLabels: ModelLabelStore
  readonly openChild: (address: SubagentAddress) => void
  readonly openChildAside: (address: SubagentAddress) => void
  /** 读取某一层的目录及其直接子级；展开与重试时调用。 */
  readonly prepareLevel: (parentSessionId: SessionId) => void
  /** 某行打开了会话之后调用，让外层浮窗或覆盖层关闭。 */
  readonly onOpened: () => void
  /** 挂载时聚焦第一行（键盘打开的浮窗用）。 */
  readonly focusFirst?: boolean
  /**
   * 渲染面板行的详情。带上它时树是单行模式（会话面板），每行在悬停卡里显示名称、负责人、
   * 状态、模型与计量；不带时是双行模式（顶部切换浮窗）。
   */
  readonly panelDetails?: PanelDetailsRenderer | undefined
  readonly t: Translate
}

/**
 * 渲染一棵子智能体树。
 * @param props - 目录数据、动作、模型目录与文案。
 * @returns 树。
 */
export function CatalogTree({
  rootSessionId,
  currentSessionId,
  catalog,
  catalogs,
  summaries,
  modelLabels,
  openChild,
  openChildAside,
  prepareLevel,
  onOpened,
  focusFirst = false,
  panelDetails,
  t,
}: CatalogTreeProps) {
  const labels = useSyncExternalStore(modelLabels.subscribe, modelLabels.getSnapshot)
  useEffect(() => {
    modelLabels.ensure()
  }, [modelLabels])
  const [expanded, setExpanded] = useState<ReadonlySet<SessionId>>(() => new Set())
  const treeRef = useRef<HTMLDivElement>(null)
  useEffect(() => {
    // effect 在提交之后跑，此时树元素已挂到文档上。
    if (focusFirst) treeItems(treeRef.current as HTMLDivElement)[0]?.focus()
  }, [focusFirst])

  const closeBranch = (root: SessionId): void => {
    const closing = new Set<SessionId>()
    const visit = (parentSessionId: SessionId): void => {
      if (closing.has(parentSessionId) || !expanded.has(parentSessionId)) return
      closing.add(parentSessionId)
      for (const entry of catalogs[parentSessionId]?.entries ?? []) visit(entry.id)
    }
    visit(root)
    setExpanded((current) => new Set([...current].filter((id) => !closing.has(id))))
  }

  const toggleBranch = (childSessionId: SessionId): void => {
    if (expanded.has(childSessionId)) {
      closeBranch(childSessionId)
      return
    }
    setExpanded((current) => new Set(current).add(childSessionId))
    prepareLevel(childSessionId)
  }

  const navigate = (event: KeyboardEvent<HTMLDivElement>): void => {
    const items = treeItems(event.currentTarget)
    const index = items.indexOf(document.activeElement as HTMLElement)
    const focusAt = (next: number): void => {
      items[(next + items.length) % items.length]?.focus()
    }
    if (items.length === 0) return
    if (event.key === 'Home') focusAt(0)
    else if (event.key === 'End') focusAt(items.length - 1)
    else if (event.key === 'ArrowDown') focusAt(index + 1)
    else if (event.key === 'ArrowUp') focusAt(index < 0 ? items.length - 1 : index - 1)
    else return
    event.preventDefault()
  }

  return (
    <div ref={treeRef} role="tree" aria-label={t('tree.aria')} onKeyDown={navigate}>
      <CatalogRows
        parentSessionId={rootSessionId}
        currentSessionId={currentSessionId}
        catalog={catalog}
        catalogs={catalogs}
        summaries={summaries}
        expanded={expanded}
        level={1}
        modelLabels={labels}
        openChild={openChild}
        openChildAside={openChildAside}
        refreshProjection={prepareLevel}
        toggleBranch={toggleBranch}
        closeCatalog={onOpened}
        panelDetails={panelDetails}
        t={t}
      />
    </div>
  )
}
