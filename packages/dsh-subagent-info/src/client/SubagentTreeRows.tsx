/**
 * 子智能体目录树：会话面板的 section 与顶部面包屑浮窗共用同一棵树的渲染。
 *
 * 逐条复刻官方 `dsh-client-ui-subagent` 的 `SubagentCatalog.tsx`（0.2.3-alpha.3）：行结构、
 * 键盘/悬停行为、HoverCard 的详情组装都照抄，只多一处——每行额外算出「模型名 · 推理等级」，
 * 单行模式（面板）时作为 HoverCard 的第二行，双行模式（顶部浮窗）时并入第二行副标题。
 */
import { useEffect, useState, type KeyboardEvent, type MouseEvent, type ReactNode } from 'react'
import {
  HoverCard,
  IconCheckOutlineRegular,
  IconChevronRightOutlineRegular,
  IconRefreshOutlineRegular,
  StateDot,
  Tooltip,
} from '@deepseek-ai/dsh-client-ui-primitives'
import type { PanelDetailsProps } from './session-panel-slots.js'
import type { SnapshotSelectorHook } from '@deepseek-ai/dsh-client-store'
import type { SessionStatusSnapshot } from '@deepseek-ai/dsh-client-ui-session/client'
import type { SessionId } from '@deepseek-ai/dsh-session/types'
import type { SubagentAddress } from '@deepseek-ai/dsh-subagent/client'
import {
  activityDuration,
  canExpandCatalog,
  completedEntry,
  entryName,
  formatDuration,
  formatExactDuration,
  formatTokens,
  tokenTotal,
  type CatalogEntry,
  type Catalogs,
  type SubagentCatalogSnapshot,
  type Summaries,
  type Translate,
} from './catalog.js'
import { modelLineOf, type ModelLabelIndex } from './model-label.js'
import css from './catalog.module.css'

/** 会话状态选择器（`uiSession.sessionStatus` 提供的标准 hook）。 */
export type UseSessionStatus = SnapshotSelectorHook<SessionStatusSnapshot>

/** 目录树一行的详情渲染器（`conversation.session.panel.details` 工厂的调用入口）。 */
export type PanelDetailsRenderer = (details: PanelDetailsProps) => ReactNode

/** 注册项注入的业务动作（与官方 `SubagentCatalogInjected` 同形）。 */
export interface SubagentCatalogActions {
  /** 打开子会话。 */
  readonly openChild: (address: SubagentAddress) => void
  /** 在右侧边栏打开子会话。 */
  readonly openChildAside: (address: SubagentAddress) => void
  /** 重新读取某个会话的投影（错误行上的「重试」）。 */
  readonly refreshProjection: (parentSessionId: SessionId) => void
  /** 显式展开或重试时读取该目录及其直接子级。 */
  readonly prepareCatalog: (parentSessionId: SessionId) => Promise<void>
}

interface CatalogRowsProps {
  parentSessionId: SessionId
  currentSessionId: SessionId | undefined
  catalog: SubagentCatalogSnapshot
  catalogs: Catalogs
  summaries: Summaries
  expanded: ReadonlySet<SessionId>
  level: number
  modelLabels: ModelLabelIndex
  openChild: (address: SubagentAddress) => void
  openChildAside: (address: SubagentAddress) => void
  refreshProjection: (parentSessionId: SessionId) => void
  toggleBranch: (childSessionId: SessionId) => void
  closeCatalog: () => void
  panelDetails: PanelDetailsRenderer | undefined
}

/** 渲染目录的一层，只沿显式展开的行递归。 */
export function CatalogRows({
  parentSessionId,
  currentSessionId,
  catalog,
  catalogs,
  summaries,
  expanded,
  level,
  modelLabels,
  openChild,
  openChildAside,
  refreshProjection,
  toggleBranch,
  closeCatalog,
  panelDetails,
  t,
}: CatalogRowsProps & { t: Translate }) {
  const dense = panelDetails !== undefined
  const [now, setNow] = useState(() => Date.now())
  const running = catalog.entries.some((entry) => entry.activity === 'running')
  useEffect(() => {
    if (!running) return
    const timer = setInterval(() => {
      setNow(Date.now())
    }, 1_000)
    return () => {
      clearInterval(timer)
    }
  }, [running])
  const emptyLoading = catalog.state === 'loading' && catalog.entries.length === 0
  const reserveDisclosure = catalog.entries.some((entry) =>
    canExpandCatalog(entry, catalogs, summaries),
  )
  return (
    <>
      {catalog.state === 'idle' && catalog.entries.length === 0 && (
        <div className={css.notice}>{t('load.idle')}</div>
      )}
      {emptyLoading && <div className={css.notice}>{t('loading.label')}</div>}
      {catalog.state === 'error' && (
        <div className={css.error}>
          <span>{catalog.error?.message ?? t('load.error')}</span>
          <button
            type="button"
            className={css.refresh}
            onClick={() => {
              refreshProjection(parentSessionId)
            }}
          >
            <IconRefreshOutlineRegular size={14} />
            {t('retry')}
          </button>
        </div>
      )}
      {catalog.entries.map((entry: CatalogEntry) => {
        const external = entry.mode === 'external'
        const childCatalog = catalogs[entry.id]
        const isCurrent = entry.id === currentSessionId
        const requiresOpening =
          summaries[entry.id]?.formatStatus === 'migration-required' ||
          childCatalog?.state === 'migration-required'
        const canExpand = canExpandCatalog(entry, catalogs, summaries)
        const isExpanded = canExpand && expanded.has(entry.id)
        const summary = summaries[entry.id]
        const description = entry.label || summary?.title
        const name = entryName(entry)
        const primaryLabel = description || name
        const secondaryLabel = description ? name : undefined
        const mode = external
          ? t('mode.external')
          : entry.mode === 'unknown'
            ? t('mode.unknown')
            : entry.mode === 'one-shot'
              ? t('mode.oneShot')
              : t('mode.continuable')
        const completed = completedEntry(entry, summary)
        const activity = external
          ? undefined
          : entry.activity === 'running'
            ? t('activity.running')
            : completed
              ? t('activity.completed')
              : t('activity.inactive')
        // 本插件新增：这一行的模型与推理等级（无持久化选择时为 undefined，整行不出现）。
        const modelLine = modelLineOf(modelLabels, summary?.projectionValues?.modelSelection)
        const secondary = [secondaryLabel, mode, activity]
          .filter((value) => value !== undefined && value !== '')
          .join(' · ')
        const totalTokens = tokenTotal(summary?.projectionValues?.tokenUsage)
        const durationMs = activityDuration(summary, entry.activity, now)
        const tokenMetric =
          totalTokens === undefined
            ? undefined
            : t('tokens.total', { value: formatTokens(totalTokens, t) })
        const durationMetric =
          durationMs === undefined
            ? undefined
            : {
                compact: formatDuration(durationMs, t),
                exact: formatExactDuration(durationMs, t),
              }
        const metrics = [tokenMetric, durationMetric?.exact]
          .filter((value) => value !== undefined)
          .join(' · ')
        const dotState = entry.activity === 'running' ? 'ongoing' : completed ? 'done' : 'idle'

        const open = (): void => {
          if (external) return
          openChild({
            parentSessionId,
            childSessionId: entry.id,
            mode: entry.mode,
          })
          closeCatalog()
        }
        const handleKey = (event: KeyboardEvent<HTMLDivElement>): void => {
          if (event.key === 'Enter' || event.key === ' ') {
            event.preventDefault()
            event.stopPropagation()
            open()
          } else if (
            (event.key === 'ArrowRight' && canExpand && !isExpanded) ||
            (event.key === 'ArrowLeft' && isExpanded)
          ) {
            event.preventDefault()
            event.stopPropagation()
            toggleBranch(entry.id)
          }
        }
        const toggle = (event: MouseEvent<HTMLButtonElement>): void => {
          event.preventDefault()
          event.stopPropagation()
          toggleBranch(entry.id)
        }

        const row = (
          <div
            role="treeitem"
            tabIndex={external ? -1 : 0}
            aria-disabled={external || undefined}
            aria-level={level}
            aria-current={isCurrent || undefined}
            aria-label={[primaryLabel, secondary, metrics]
              .filter((value) => value !== '')
              .join(' ')}
            {...(canExpand ? { 'aria-expanded': isExpanded } : {})}
            className={css.row}
            onClick={open}
            onKeyDown={handleKey}
          >
            {!canExpand ? (
              reserveDisclosure && <span className={css.disclosureSpace} />
            ) : (
              <button
                type="button"
                tabIndex={-1}
                className={`${css.disclosure} ${isExpanded ? css.disclosureOpen : ''}`}
                aria-label={t(isExpanded ? 'branch.collapse' : 'branch.expand', {
                  label: primaryLabel,
                })}
                onClick={toggle}
              >
                <IconChevronRightOutlineRegular />
              </button>
            )}
            <div className={css.clickarea}>
              <span className={css.rowActivitySlot}>
                <StateDot state={dotState} />
              </span>
              <span className={css.content}>
                <span className={`${css.label} ${isCurrent ? css.currentLabel : ''}`}>
                  {primaryLabel}
                </span>
                {!dense && secondaryLabel !== undefined && (
                  <span className={css.secondaryLabel}>
                    {[secondaryLabel, modelLine].filter((value) => value !== undefined).join(' · ')}
                  </span>
                )}
              </span>
              {dense
                ? durationMetric !== undefined && (
                    <span className={css.duration}>{durationMetric.compact}</span>
                  )
                : metrics !== '' && (
                    <span className={css.metrics}>
                      {tokenMetric !== undefined && (
                        <span className={css.metricToken}>{tokenMetric}</span>
                      )}
                      {durationMetric !== undefined && (
                        <span className={css.metricDuration}>{durationMetric.compact}</span>
                      )}
                    </span>
                  )}
              {isCurrent ? (
                <span
                  className={`${css.sidebarSpace} ${css.currentCheck}`}
                  aria-hidden
                  data-subagent-current
                >
                  <IconCheckOutlineRegular size={16} />
                </span>
              ) : external ? (
                <span className={css.sidebarSpace} />
              ) : (
                <Tooltip label={t('open.sidebar')} delayMs={500} side="bottom" align="end">
                  <button
                    type="button"
                    className={css.sidebarButton}
                    aria-label={t('open.sidebar.aria', { label: primaryLabel })}
                    onClick={(event) => {
                      event.preventDefault()
                      event.stopPropagation()
                      openChildAside({
                        parentSessionId,
                        childSessionId: entry.id,
                        mode: entry.mode,
                      })
                      closeCatalog()
                    }}
                    onKeyDown={(event) => {
                      event.stopPropagation()
                    }}
                  >
                    <IconChevronRightOutlineRegular />
                  </button>
                </Tooltip>
              )}
            </div>
          </div>
        )
        const details = panelDetails?.({
          title: primaryLabel,
          lines: [
            ...(secondaryLabel === undefined ? [] : [t('hover.owner', { name: secondaryLabel })]),
            // 本插件新增：模型行紧跟负责人行，措辞与「负责人：」同形，避免两行次级文本难以分辨。
            ...(modelLine === undefined ? [] : [t('hover.model', { model: modelLine })]),
          ],
          status: {
            state: dotState,
            label: [activity, mode].filter((value) => value !== undefined).join(' · '),
          },
          facts: [
            ...(tokenMetric === undefined ? [] : [{ kind: 'tokens' as const, label: tokenMetric }]),
            ...(durationMetric === undefined
              ? []
              : [{ kind: 'duration' as const, label: durationMetric.exact }]),
          ],
        })

        return (
          <div key={entry.id} className={css.node}>
            {dense ? <HoverCard grouped anchor={row} content={details} /> : row}
            {!isExpanded && !external && !requiresOpening && childCatalog?.state === 'error' && (
              <div className={css.error} role="alert">
                <span>{t('load.error')}</span>
                <button
                  type="button"
                  className={css.refresh}
                  onClick={() => {
                    refreshProjection(entry.id)
                  }}
                >
                  <IconRefreshOutlineRegular size={14} />
                  {t('retry')}
                </button>
              </div>
            )}
            {childCatalog !== undefined && isExpanded && (
              <div role="group" className={css.children}>
                <CatalogRows
                  parentSessionId={entry.id}
                  currentSessionId={currentSessionId}
                  catalog={childCatalog}
                  catalogs={catalogs}
                  summaries={summaries}
                  expanded={expanded}
                  level={level + 1}
                  modelLabels={modelLabels}
                  openChild={openChild}
                  openChildAside={openChildAside}
                  refreshProjection={refreshProjection}
                  toggleBranch={toggleBranch}
                  closeCatalog={closeCatalog}
                  panelDetails={panelDetails}
                  t={t}
                />
              </div>
            )}
          </div>
        )
      })}
    </>
  )
}
