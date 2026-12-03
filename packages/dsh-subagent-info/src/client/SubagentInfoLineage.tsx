/**
 * 子智能体会话标题旁的兄弟切换器：标题 + chevron，悬停 150ms 展开当前父会话的整棵兄弟树，
 * 离开两个面 120ms 后收起；点击钉住，外点或 Escape 关闭。逐条复刻官方
 * `SubagentHeaderLineage.tsx`，树本身复用本插件的 `CatalogTree`（双行模式，第二行带模型）。
 */
import { useCallback, useEffect, useId, useMemo, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import type { KeyboardEvent, ReactNode } from 'react'
import { MenuSurface } from '@deepseek-ai/dsh-client-ui-primitives'
import type {
  InjectFace,
  PropsLocale,
  PropsRuntime,
  TranslateNS,
} from '@deepseek-ai/dsh-client-ui-slots'
import type { SessionId } from '@deepseek-ai/dsh-session/types'
import type { UseSession } from '@deepseek-ai/dsh-client-ui-session/client'
import type {} from '@deepseek-ai/dsh-client-ui-conversation/client'
import { NS } from './locales.js'
import {
  deriveCatalogs,
  entryName,
  levelPreparer,
  treeItems,
  type SubagentCatalogSnapshot,
} from './catalog.js'
import { CatalogTree } from './SubagentTree.js'
import type { SubagentInfoInjected } from './SubagentInfoSection.js'
import type { UseSessionStatus } from './SubagentTreeRows.js'
import css from './catalog.module.css'

/** 面包屑切换器的完整 props。 */
export type SubagentInfoLineageProps = PropsRuntime<'conversation.session.header.lineage'> &
  InjectFace<SubagentInfoInjected> &
  PropsLocale<typeof NS>

function SwitcherIcon() {
  return (
    <svg width="16" height="16" viewBox="0 0 20 20" fill="none" aria-hidden="true">
      <path
        d="M5.99951 12.7L8.95546 14.9478C9.40011 15.2859 9.62244 15.455 9.87526 15.488C9.95774 15.4988 10.0413 15.4988 10.1238 15.488C10.3766 15.455 10.5989 15.2859 11.0436 14.9478L13.9995 12.7"
        stroke="currentColor"
        strokeWidth="1.5"
      />
      <path
        d="M13.9995 7.7417L11.0436 5.49387C10.5989 5.15574 10.3766 4.98668 10.1238 4.95362C10.0413 4.94283 9.95775 4.94283 9.87527 4.95362C9.62245 4.98668 9.40012 5.15574 8.95547 5.49387L5.99952 7.7417"
        stroke="currentColor"
        strokeWidth="1.5"
      />
    </svg>
  )
}

interface SwitcherProps extends Omit<SubagentInfoInjected, 'refreshProjection'> {
  readonly rootSessionId: SessionId
  readonly currentSessionId: SessionId
  readonly displayTitle: string
  readonly openTitle?: (() => void) | undefined
  readonly useSessions: SubagentInfoLineageProps['useSessions']
  readonly useSessionStatus: UseSessionStatus
  readonly t: TranslateNS<typeof NS>
}

/**
 * 把浮窗挂到宿主 document 上。官方的 useDocumentPortal 标准 seat 在 0.2.2 基线里没有，
 * 等价实现就是 portal 到 body：锚点定位与键盘冒泡都与在树内渲染一致。
 * @param props - 浮层内容与冒泡的按键处理。
 * @returns 挂在 body 上的浮层。
 */
function DocumentPortal({
  children,
  onKeyDown,
}: {
  readonly children: ReactNode
  readonly onKeyDown?: (event: KeyboardEvent<HTMLDivElement>) => void
}) {
  return createPortal(<div onKeyDown={onKeyDown}>{children}</div>, document.body)
}

/**
 * 标题 + chevron 的下拉切换器。
 * @param props - 树根、当前会话、标题、会话 hook、动作、模型目录与文案。
 * @returns 切换器。
 */
function Switcher({
  rootSessionId,
  currentSessionId,
  displayTitle,
  openTitle,
  useSessions,
  useSessionStatus,
  openChild,
  openChildAside,
  prepareCatalog,
  modelLabels,
  t,
}: SwitcherProps) {
  const projections = useSessions((state) => state.projectionsBySession)
  const summaries = useSessions((state) => state.byId)
  const statuses = useSessionStatus((value) => value)
  const catalogs = useMemo(
    () => deriveCatalogs(projections, summaries, statuses),
    [projections, summaries, statuses],
  )
  const catalog: SubagentCatalogSnapshot = catalogs[rootSessionId] ?? {
    entries: [],
    state: 'idle',
    error: null,
  }
  const prepareLevel = levelPreparer(prepareCatalog)
  const [open, setOpen] = useState<'closed' | 'hover' | 'pinned' | 'keyboard'>('closed')
  const rootRef = useRef<HTMLDivElement>(null)
  const triggerRef = useRef<HTMLButtonElement>(null)
  const menuRef = useRef<HTMLDivElement>(null)
  const anchorName = `--dsh-subagents-${useId().replace(/[^\w-]/g, '')}`
  const hoverTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined)
  const currentEntry = catalog.entries.find((entry) => entry.id === currentSessionId)
  const title =
    currentEntry !== undefined ? currentEntry.label || entryName(currentEntry) : displayTitle
  const shown = open !== 'closed'

  const cancelHover = useCallback((): void => {
    clearTimeout(hoverTimer.current)
    hoverTimer.current = undefined
  }, [])
  const close = useCallback(
    (restoreFocus = false): void => {
      cancelHover()
      setOpen('closed')
      if (restoreFocus)
        queueMicrotask(() => {
          triggerRef.current?.focus()
        })
    },
    [cancelHover],
  )
  const dismiss = useCallback(
    (event: KeyboardEvent<HTMLDivElement>): void => {
      if (event.key !== 'Escape') return
      event.preventDefault()
      close(menuRef.current?.contains(document.activeElement) === true)
    },
    [close],
  )

  useEffect(() => {
    if (!shown) return
    const closeOutside = (event: PointerEvent): void => {
      const target = event.target as Node
      if (!rootRef.current?.contains(target) && !menuRef.current?.contains(target)) close()
    }
    document.addEventListener('pointerdown', closeOutside)
    return () => {
      document.removeEventListener('pointerdown', closeOutside)
    }
  }, [shown, close])
  useEffect(() => cancelHover, [])

  const hoverIn = (pointerType: string): void => {
    if (pointerType === 'touch') return
    cancelHover()
    if (shown) return
    hoverTimer.current = setTimeout(() => {
      setOpen('hover')
    }, 150)
  }
  const hoverOut = (): void => {
    cancelHover()
    if (open !== 'hover') return
    hoverTimer.current = setTimeout(() => {
      setOpen('closed')
    }, 120)
  }

  return (
    <div
      className={`${css.root} ${css.switcherRoot}`}
      ref={rootRef}
      data-subagent-action
      onPointerLeave={hoverOut}
    >
      <button
        ref={triggerRef}
        style={{ anchorName }}
        type="button"
        className={`${css.switcherTrigger} ${openTitle !== undefined ? css.ancestorSwitcherTrigger : ''}`}
        aria-haspopup="dialog"
        aria-expanded={shown}
        aria-label={t('switcher.aria', { title })}
        onPointerEnter={(event) => {
          hoverIn(event.pointerType)
        }}
        onClick={() => {
          cancelHover()
          if (openTitle !== undefined) {
            close()
            openTitle()
            return
          }
          setOpen('pinned')
          prepareLevel(rootSessionId)
          queueMicrotask(() => {
            menuRef.current?.focus()
          })
        }}
        onKeyDown={(event) => {
          if (event.key !== 'ArrowDown') return
          event.preventDefault()
          // 浮窗可能在行数据到达前就打开了，焦点还在触发器上；这时这次按键把它移进浮窗。
          const menu = menuRef.current
          if (shown && menu !== null) {
            ;(treeItems(menu)[0] ?? menu).focus()
            return
          }
          setOpen('keyboard')
          prepareLevel(rootSessionId)
        }}
      >
        <span className={css.switcherTitle}>{title}</span>
        <SwitcherIcon />
      </button>
      {shown && (
        <DocumentPortal onKeyDown={dismiss}>
          <MenuSurface
            ref={menuRef}
            className={css.menu}
            style={{ positionAnchor: anchorName }}
            role="dialog"
            tabIndex={-1}
            aria-label={t('tree.aria')}
            data-subagent-panel
            onKeyDown={(event) => {
              // 钉住的浮窗自己拿焦点；行拿到焦点后由树处理按键。
              if (event.target !== event.currentTarget) return
              const items = treeItems(event.currentTarget)
              const row =
                event.key === 'ArrowDown' || event.key === 'Home'
                  ? items[0]
                  : event.key === 'ArrowUp' || event.key === 'End'
                    ? items.at(-1)
                    : undefined
              if (row === undefined) return
              event.preventDefault()
              row.focus()
            }}
            onPointerEnter={(event) => {
              if (event.pointerType !== 'touch') cancelHover()
            }}
            onPointerLeave={hoverOut}
          >
            <div className={css.menuBody}>
              <CatalogTree
                rootSessionId={rootSessionId}
                currentSessionId={currentSessionId}
                catalog={catalog}
                catalogs={catalogs}
                summaries={summaries}
                modelLabels={modelLabels}
                openChild={openChild}
                openChildAside={openChildAside}
                prepareLevel={prepareLevel}
                onOpened={() => {
                  close()
                }}
                focusFirst={open === 'keyboard'}
                t={t}
              />
            </div>
          </MenuSurface>
        </DocumentPortal>
      )}
    </div>
  )
}

/**
 * 渲染一个面包屑标题及其兄弟切换器。会话自身的子智能体由会话面板 section 列出。
 * @param props - 面包屑标题、会话标准 props、目录动作与模型目录。
 * @returns 标题 + 切换器；根会话上不渲染。
 */
export function SubagentInfoLineage({
  lineageSessionId,
  displayTitle,
  openTitle,
  useSessions,
  useSession,
  useSessionStatus,
  openChild,
  openChildAside,
  prepareCatalog,
  modelLabels,
  t,
}: SubagentInfoLineageProps) {
  const address = useSession((session) => session.subagent?.address)
  const parentId = useSessions((state) => {
    if (address?.childSessionId === lineageSessionId) return address.parentSessionId
    for (const [parentId, snapshot] of Object.entries(state.projectionsBySession)) {
      if (
        (snapshot.values.subagentCatalog as readonly { id: SessionId }[] | undefined)?.some(
          (entry) => entry.id === lineageSessionId,
        )
      )
        return parentId as SessionId
    }
    const summary = state.byId[lineageSessionId]
    return summary?.origin === 'subagent' ? summary.parentId : undefined
  })
  if (parentId === undefined) return null
  return (
    <Switcher
      key={`switcher:${lineageSessionId}`}
      rootSessionId={parentId}
      currentSessionId={lineageSessionId}
      displayTitle={displayTitle}
      {...(openTitle === undefined ? {} : { openTitle })}
      useSessions={useSessions}
      useSessionStatus={useSessionStatus}
      openChild={openChild}
      openChildAside={openChildAside}
      prepareCatalog={prepareCatalog}
      modelLabels={modelLabels}
      t={t}
    />
  )
}

/** `useSession` 的类型只在这里用到，显式引用避免 lint 判为未使用。 */
export type { UseSession }
