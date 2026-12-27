/**
 * 模型菜单：触发器 + 面板（一级供应商 → 二级模型浮层）、顶部搜索行、快捷区（常用 / 最近）。
 *
 * 交互按设计文档 §3.2 / §8：面板 portal 到 document.body（避开 composer 裁剪），右对齐
 * 触发器向上展开、空间不足翻向下；hover 与键盘共用同一份高亮状态；hover 一级行 150ms 后
 * 展开二级浮层、离开 100ms 后收起。选中结果交回容器注入的 select，本组件只持有局部交互状态。
 */
import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type KeyboardEvent,
} from 'react'
import { createPortal } from 'react-dom'
import {
  IconCheckOutlineRegular,
  IconChevronDownOutlineRegular,
  IconChevronRightOutlineRegular,
  IconClockOutlineRegular,
  IconDataOutlineRegular,
  IconPinFillRegular,
  IconSearchOutlineRegular,
  MenuSurface,
  Tooltip,
} from '@deepseek-ai/dsh-client-ui-primitives/client'
import type { ModelProviderGroup } from '@deepseek-ai/dsh-api-settings-controller/types'
import type { ModelSelection } from '@deepseek-ai/dsh-api-session-controller/types'
import type { ModelDirectoryState } from '@deepseek-ai/dsh-client-ui-model-selection/client'
import type { OptionRow, SeatT, SeatTier, SelectOutcome } from './types.js'
import { effortFor, findOption, matches, optionKey } from './types.js'
import { readUsage, recordUsage, selectionKey, shortlist, type UsageTable } from './usage.js'
import css from './menu.module.css'

/** 面板宽度；窄视口下收窄到视口内（见 place 的计算）。 */
const PANEL_WIDTH = 336

/** 二级浮层宽度。 */
const FLYOUT_WIDTH = 288

/** 面板 / 浮层与视口边缘的安全间距。 */
const VIEW_GAP = 8

/** 面板与触发器、浮层与供应商行之间的贴合间距。 */
const ANCHOR_GAP = 6

/** 面板最大高度（可用空间足够时的上限）。 */
const PANEL_MAX_HEIGHT = 480

/** 可用空间不足时的最小高度，再小就整体滚动。 */
const PANEL_MIN_HEIGHT = 160

/** 二级浮层最大高度。 */
const FLYOUT_MAX_HEIGHT = 360

/** hover 一级行的展开延迟（防误触）。 */
const OPEN_HOVER_MS = 150

/** 浮层收起延迟（留给指针从一级行移进浮层）。 */
const CLOSE_HOVER_MS = 100

/** 切换成功后的转圈时长（设计文档 §3.6）。 */
const SWITCH_FEEDBACK_MS = 420

/** 搜索行的两种形态：一行提示 / 真实输入框。 */
type SearchMode = 'idle' | 'input'

/** 主面板里的一行：小节标题、供应商行或模型行。 */
type MenuRow =
  | { kind: 'section'; id: string; label: string }
  | { kind: 'provider'; id: string; provider: ModelProviderGroup }
  | {
      kind: 'option'
      id: string
      option: OptionRow
      source: 'model' | 'pinned' | 'recent' | 'search'
    }

/** 面板定位（fixed 坐标；flip 为 up 时贴触发器上沿、down 时贴下沿）。 */
interface PanelPlacement {
  left: number
  width: number
  maxHeight: number
  flip: 'up' | 'down'
  top?: number
  bottom?: number
}

/** 二级浮层定位。 */
interface FlyoutPlacement {
  left: number
  /** 理想顶部：与该供应商行顶部对齐（减 ANCHOR_GAP）；视口不够时由布局测量后的 top 修正。 */
  anchorTop: number
  top: number
  width: number
  maxHeight: number
  side: 'left' | 'right'
}

/** 打开的二级浮层：供应商、对应的一级行、定位与内部高亮行。 */
interface FlyoutState {
  providerId: string
  rowId: string
  placement: FlyoutPlacement
  highlight: string | null
}

/** 模型菜单的属性：目录快照 + 当前选择 + 宽度档位 + 数据面回调 + 文案函数。 */
export interface ModelMenuProps {
  state: ModelDirectoryState
  current: OptionRow | undefined
  locked: boolean
  tier: SeatTier
  load: () => void
  select: (selection: ModelSelection) => Promise<SelectOutcome | undefined>
  t: SeatT
}

/** 事件目标是否在可编辑控件里（此时不拦截斜杠这类全局按键）。 */
function isEditable(node: HTMLElement): boolean {
  if (node.isContentEditable) return true
  return node.closest('input, textarea, select') !== null
}

/** 在环形列表里前进一步：没有高亮时按方向落到首 / 尾。 */
function stepIndex(at: number, step: number, length: number): number {
  if (at < 0) return step > 0 ? 0 : length - 1
  return (at + step + length) % length
}

/**
 * 主面板的行：有查询串时是跨供应商扁平结果；否则先快捷区、
 * 再按「单供应商平铺 / 多供应商一级列表」分叉。
 * @param groups - 目录里的供应商分组。
 * @param query - 搜索串（大小写不敏感）。
 * @param usage - 本机记账表。
 * @param t - 文案函数。
 * @returns 主面板行序列。
 */
function buildRows(
  groups: readonly ModelProviderGroup[],
  query: string,
  usage: UsageTable,
  t: SeatT,
): MenuRow[] {
  const trimmed = query.trim().toLowerCase()
  if (trimmed !== '') {
    const matched: MenuRow[] = []
    for (const provider of groups) {
      for (const model of provider.models) {
        if (!matches(provider, model, trimmed)) continue
        matched.push({
          kind: 'option',
          id: optionKey(provider.id, model.id),
          option: { provider, model },
          source: 'search',
        })
      }
    }
    return matched
  }
  const rows: MenuRow[] = []
  const quick: MenuRow[] = []
  for (const entry of shortlist(usage)) {
    const option = findOption(groups, entry.key)
    if (option === undefined) continue
    quick.push({ kind: 'option', id: entry.key, option, source: entry.kind })
  }
  if (quick.length > 0) {
    rows.push({ kind: 'section', id: 'section:shortlist', label: t('menu.shortlist') })
    rows.push(...quick)
  }
  if (groups.length === 1) {
    const provider = groups[0]
    rows.push({ kind: 'section', id: 'section:all', label: t('menu.allModels') })
    for (const model of provider.models) {
      rows.push({
        kind: 'option',
        id: optionKey(provider.id, model.id),
        option: { provider, model },
        source: 'model',
      })
    }
    return rows
  }
  if (groups.length > 1) {
    rows.push({ kind: 'section', id: 'section:providers', label: t('menu.providers') })
    for (const provider of groups) {
      rows.push({ kind: 'provider', id: `provider:${provider.id}`, provider })
    }
  }
  return rows
}

/**
 * 模型菜单：触发器按钮与它的浮层面板。
 * @param props - 目录快照、当前选择、锁定/宽度档位、加载与提交回调、文案函数。
 */
export function ModelMenu(props: ModelMenuProps) {
  const { state, current, locked, tier, load, select, t } = props
  const [open, setOpen] = useState(false)
  const [searchMode, setSearchMode] = useState<SearchMode>('idle')
  const [query, setQuery] = useState('')
  const [highlight, setHighlight] = useState<string | null>(null)
  const [flyout, setFlyout] = useState<FlyoutState | null>(null)
  const [placement, setPlacement] = useState<PanelPlacement | null>(null)
  const [usage, setUsage] = useState<UsageTable>({})
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const triggerRef = useRef<HTMLButtonElement | null>(null)
  const menuRef = useRef<HTMLDivElement | null>(null)
  const flyoutRef = useRef<HTMLDivElement | null>(null)
  const searchRef = useRef<HTMLInputElement | null>(null)
  const providerRefs = useRef(new Map<string, HTMLButtonElement>())
  const openTimer = useRef<number | null>(null)
  const closeTimer = useRef<number | null>(null)
  const feedbackTimer = useRef<number | null>(null)
  const submitAt = useRef(0)
  const pending = busy || state.status === 'selecting'
  const rows = useMemo(
    () => buildRows(state.groups, query, usage, t),
    [state.groups, query, usage, t],
  )
  const navIds = useMemo(
    () => rows.filter((row) => row.kind !== 'section').map((row) => row.id),
    [rows],
  )
  const flyoutProvider =
    flyout === null ? undefined : state.groups.find((group) => group.id === flyout.providerId)
  const flyoutOpen = flyout !== null && flyoutProvider !== undefined
  const selectedKey =
    state.current === null ? null : optionKey(state.current.provider, state.current.model)
  const loading =
    (state.status === 'loading' || state.status === 'idle') && state.groups.length === 0

  /** 收起面板；键盘 / 选中路径把焦点还给触发器。 */
  const close = useCallback((restoreFocus = true) => {
    setOpen(false)
    setFlyout(null)
    setSearchMode('idle')
    setQuery('')
    setError(null)
    if (restoreFocus) triggerRef.current?.focus()
  }, [])

  /** 打开面板：刷新本机记账快照，清掉上一轮的查询与错误。 */
  const show = useCallback(
    (mode: SearchMode) => {
      if (locked) return
      setUsage(readUsage())
      setQuery('')
      setSearchMode(mode)
      setError(null)
      setHighlight(null)
      setFlyout(null)
      setOpen(true)
      load()
    },
    [locked, load],
  )

  /** 按触发器实际位置算面板坐标：优先向上，空间不足翻向下。 */
  const place = useCallback(() => {
    const trigger = triggerRef.current
    if (trigger === null) return
    const rect = trigger.getBoundingClientRect()
    const width = Math.min(PANEL_WIDTH, window.innerWidth - VIEW_GAP * 2)
    const above = rect.top - VIEW_GAP * 2
    const below = window.innerHeight - rect.bottom - VIEW_GAP * 2
    const flip: 'up' | 'down' = above >= PANEL_MIN_HEIGHT || above >= below ? 'up' : 'down'
    const room = flip === 'up' ? above : below
    const maxHeight = Math.max(PANEL_MIN_HEIGHT, Math.min(PANEL_MAX_HEIGHT, room))
    const wanted = rect.right - width
    const left = Math.max(VIEW_GAP, Math.min(wanted, window.innerWidth - width - VIEW_GAP))
    setPlacement(
      flip === 'up'
        ? { left, width, maxHeight, flip, bottom: window.innerHeight - rect.top + ANCHOR_GAP }
        : { left, width, maxHeight, flip, top: rect.bottom + ANCHOR_GAP },
    )
  }, [])

  useEffect(() => {
    if (!open) return
    place()
    const onResize = () => {
      place()
      setFlyout(null)
    }
    // 只认「面板之外」的滚动：面板与二级浮层自己滚动（27 个模型的列表、拖动滚动条）
    // 时不该被当成页面滚动——以前 capture 阶段一律收起浮层，滚一下列表浮层就消失。
    const onScroll = (event: Event) => {
      const target = event.target
      if (
        target instanceof Node &&
        (menuRef.current?.contains(target) === true || flyoutRef.current?.contains(target) === true)
      ) {
        return
      }
      place()
      setFlyout(null)
    }
    window.addEventListener('resize', onResize)
    window.addEventListener('scroll', onScroll, true)
    return () => {
      window.removeEventListener('resize', onResize)
      window.removeEventListener('scroll', onScroll, true)
    }
  }, [open, place])

  useEffect(() => {
    if (!open) return
    const onPointerDown = (event: PointerEvent) => {
      const target = event.target as Node | null
      if (target === null) return
      if (menuRef.current?.contains(target) === true) return
      if (flyoutRef.current?.contains(target) === true) return
      if (triggerRef.current?.contains(target) === true) return
      close(false)
    }
    document.addEventListener('pointerdown', onPointerDown, true)
    return () => document.removeEventListener('pointerdown', onPointerDown, true)
  }, [open, close])

  // 面板关着时按斜杠直接开面板并进入搜索态；输入框里的斜杠不拦截。
  useEffect(() => {
    const onKeyDown = (event: globalThis.KeyboardEvent) => {
      if (event.key !== '/' || event.metaKey || event.ctrlKey || event.altKey) return
      const target = event.target
      if (target instanceof HTMLElement && isEditable(target)) return
      if (locked) return
      event.preventDefault()
      if (open) setSearchMode('input')
      else show('input')
    }
    document.addEventListener('keydown', onKeyDown)
    return () => document.removeEventListener('keydown', onKeyDown)
  }, [locked, open, show])

  // 打开面板或换查询串时，高亮落到「当前选中行，否则第一行」。
  useEffect(() => {
    if (!open) return
    const wanted =
      current === undefined ? undefined : optionKey(current.provider.id, current.model.id)
    const next = wanted !== undefined && navIds.includes(wanted) ? wanted : navIds[0]
    setHighlight(next ?? null)
  }, [open, query])

  // 打开面板后把焦点交给面板容器（键盘导航）或搜索输入框（斜杠直达）。
  useEffect(() => {
    if (!open) return
    const timer = window.setTimeout(() => {
      if (searchMode === 'input') searchRef.current?.focus()
      else menuRef.current?.focus()
    }, 0)
    return () => window.clearTimeout(timer)
  }, [open, searchMode])

  useEffect(
    () => () => {
      if (openTimer.current !== null) window.clearTimeout(openTimer.current)
      if (closeTimer.current !== null) window.clearTimeout(closeTimer.current)
      if (feedbackTimer.current !== null) window.clearTimeout(feedbackTimer.current)
    },
    [],
  )

  /** 提交一次切换：成功记账并稍后收面板，失败留在面板里显示错误行。 */
  const choose = (option: OptionRow) => {
    if (locked || pending) return
    const selection: ModelSelection = {
      provider: option.provider.id,
      model: option.model.id,
      reasoningEffort: effortFor(option, state),
    }
    submitAt.current = Date.now()
    setBusy(true)
    setError(null)
    select(selection).then(
      (result) => {
        if (result !== undefined && !result.ok) {
          setError(t('model.failed', { message: result.error.message }))
          setBusy(false)
          return
        }
        setUsage(recordUsage(selectionKey(selection)))
        const settle = Math.max(0, SWITCH_FEEDBACK_MS - (Date.now() - submitAt.current))
        feedbackTimer.current = window.setTimeout(() => {
          feedbackTimer.current = null
          setBusy(false)
          close()
        }, settle)
      },
      (reason: unknown) => {
        setError(
          t('model.failed', {
            message: reason instanceof Error ? reason.message : String(reason),
          }),
        )
        setBusy(false)
      },
    )
  }

  /** 展开某个供应商的二级浮层：贴着该行右侧，右侧空间不足翻到左侧。 */
  const openFlyout = useCallback(
    (providerId: string, rowId: string) => {
      if (openTimer.current !== null) {
        window.clearTimeout(openTimer.current)
        openTimer.current = null
      }
      if (closeTimer.current !== null) {
        window.clearTimeout(closeTimer.current)
        closeTimer.current = null
      }
      const element = providerRefs.current.get(rowId)
      const group = state.groups.find((candidate) => candidate.id === providerId)
      if (element === undefined || group === undefined) return
      const rect = element.getBoundingClientRect()
      const width = Math.min(FLYOUT_WIDTH, window.innerWidth - VIEW_GAP * 2)
      const toRight = rect.right + ANCHOR_GAP
      const side: 'left' | 'right' =
        toRight + width <= window.innerWidth - VIEW_GAP ? 'right' : 'left'
      const wanted = side === 'right' ? toRight : rect.left - ANCHOR_GAP - width
      const left = Math.max(VIEW_GAP, Math.min(wanted, window.innerWidth - width - VIEW_GAP))
      const maxHeight = Math.min(FLYOUT_MAX_HEIGHT, window.innerHeight - VIEW_GAP * 2)
      // 贴行对齐：用行的顶部做锚点。**不能用 maxHeight 预判**——浮层实际高度取决于模型数量，
      // 拿 360px 的潜在高度去钳制，会让只有两行的短浮层被顶到窗口上半部（小窗口实测偏移 200px）。
      const anchorTop = Math.max(VIEW_GAP, rect.top - ANCHOR_GAP)
      const selected =
        state.current !== null && state.current.provider === providerId
          ? optionKey(providerId, state.current.model)
          : null
      setHighlight(rowId)
      setFlyout({
        providerId,
        rowId,
        placement: { left, anchorTop, top: anchorTop, width, maxHeight, side },
        highlight: selected,
      })
    },
    [state.groups, state.current],
  )

  /** 立即收起二级浮层。 */
  const closeFlyout = useCallback(() => {
    if (openTimer.current !== null) {
      window.clearTimeout(openTimer.current)
      openTimer.current = null
    }
    if (closeTimer.current !== null) {
      window.clearTimeout(closeTimer.current)
      closeTimer.current = null
    }
    setFlyout(null)
  }, [])

  // 浮层的真实高度只有渲染后才知道：先按行顶对齐，若会越过视口底部再整体上移刚好够放。
  // 用 useLayoutEffect 保证修正发生在绘制前（用户看不到跳动）。
  useLayoutEffect(() => {
    const element = flyoutRef.current
    if (element === null || flyout === null) return
    const height = element.getBoundingClientRect().height
    const limit = Math.max(VIEW_GAP, window.innerHeight - VIEW_GAP - height)
    const top = Math.min(flyout.placement.anchorTop, limit)
    if (Math.abs(top - flyout.placement.top) < 0.5) return
    setFlyout((previous) =>
      previous === null ? previous : { ...previous, placement: { ...previous.placement, top } },
    )
  }, [flyout])

  /** 延迟收起浮层（指针从一级行移向浮层时留出通路）。 */
  const scheduleClose = () => {
    if (closeTimer.current !== null) window.clearTimeout(closeTimer.current)
    closeTimer.current = window.setTimeout(() => {
      closeTimer.current = null
      setFlyout(null)
    }, CLOSE_HOVER_MS)
  }

  /** 取消排队中的收起。 */
  const cancelClose = () => {
    if (closeTimer.current !== null) {
      window.clearTimeout(closeTimer.current)
      closeTimer.current = null
    }
  }

  /** hover 一级行：高亮它，150ms 后展开它自己的浮层。 */
  const hoverProvider = (row: Extract<MenuRow, { kind: 'provider' }>) => {
    setHighlight(row.id)
    cancelClose()
    if (flyout?.providerId === row.provider.id) return
    if (openTimer.current !== null) window.clearTimeout(openTimer.current)
    openTimer.current = window.setTimeout(() => {
      openTimer.current = null
      openFlyout(row.provider.id, row.id)
    }, OPEN_HOVER_MS)
  }

  /** hover 主面板里的模型行：高亮并让开着的浮层进入收起倒计时。 */
  const hoverOption = (id: string) => {
    setHighlight(id)
    if (openTimer.current !== null) {
      window.clearTimeout(openTimer.current)
      openTimer.current = null
    }
    if (flyout !== null) scheduleClose()
  }

  /** hover 浮层里的模型行：只更新浮层内部高亮。 */
  const hoverFlyoutOption = (id: string) => {
    cancelClose()
    if (flyout !== null) setFlyout({ ...flyout, highlight: id })
  }

  /** 方向键：浮层开着时在浮层内移动，否则在主面板里移动。 */
  const move = (step: number) => {
    if (flyoutOpen && flyout !== null && flyoutProvider !== undefined) {
      const ids = flyoutProvider.models.map((model) => optionKey(flyout.providerId, model.id))
      if (ids.length === 0) return
      const at = flyout.highlight === null ? -1 : ids.indexOf(flyout.highlight)
      setFlyout({ ...flyout, highlight: ids[stepIndex(at, step, ids.length)] })
      return
    }
    if (navIds.length === 0) return
    const at = highlight === null ? -1 : navIds.indexOf(highlight)
    const next = navIds[stepIndex(at, step, navIds.length)]
    setHighlight(next)
    const row = rows.find((candidate) => candidate.id === next)
    if (row?.kind === 'provider') {
      if (flyout !== null && flyout.providerId !== row.provider.id) {
        openFlyout(row.provider.id, row.id)
      }
      return
    }
    closeFlyout()
  }

  /** Home / End：跳到当前列表的首行或尾行。 */
  const jump = (where: 'first' | 'last') => {
    if (flyoutOpen && flyout !== null && flyoutProvider !== undefined) {
      const ids = flyoutProvider.models.map((model) => optionKey(flyout.providerId, model.id))
      if (ids.length === 0) return
      const target = where === 'first' ? ids[0] : ids[ids.length - 1]
      setFlyout({ ...flyout, highlight: target })
      return
    }
    if (navIds.length === 0) return
    setHighlight(where === 'first' ? navIds[0] : navIds[navIds.length - 1])
  }

  /** 面板内的键盘处理：Esc 分级、方向键、Home/End、Enter。 */
  const onPanelKeyDown = (event: KeyboardEvent<HTMLElement>) => {
    const key = event.key
    if (key === 'Escape') {
      event.preventDefault()
      event.stopPropagation()
      if (flyoutOpen) {
        closeFlyout()
        return
      }
      // Esc 分级（设计文档 §8）：先退出搜索态（清查询串），再关面板。
      if (searchMode === 'input') {
        if (query !== '') setQuery('')
        setSearchMode('idle')
        return
      }
      close()
      return
    }
    if (key === 'Tab') {
      close(false)
      return
    }
    if (key === 'ArrowDown' || key === 'ArrowUp') {
      event.preventDefault()
      move(key === 'ArrowDown' ? 1 : -1)
      return
    }
    if (key === 'Home' || key === 'End') {
      event.preventDefault()
      jump(key === 'Home' ? 'first' : 'last')
      return
    }
    if (key === 'ArrowRight') {
      const row = rows.find((candidate) => candidate.id === highlight)
      if (row?.kind === 'provider') {
        event.preventDefault()
        openFlyout(row.provider.id, row.id)
      }
      return
    }
    if (key === 'ArrowLeft') {
      if (flyoutOpen) {
        event.preventDefault()
        closeFlyout()
      }
      return
    }
    if (key !== 'Enter') return
    if (flyoutOpen && flyout !== null && flyoutProvider !== undefined) {
      event.preventDefault()
      const option = flyoutProvider.models.find(
        (model) => optionKey(flyout.providerId, model.id) === flyout.highlight,
      )
      if (option !== undefined) choose({ provider: flyoutProvider, model: option })
      return
    }
    const row = rows.find((candidate) => candidate.id === highlight)
    if (row === undefined) return
    event.preventDefault()
    if (row.kind === 'provider') openFlyout(row.provider.id, row.id)
    else if (row.kind === 'option') choose(row.option)
  }

  const label = current?.model.name ?? state.current?.model ?? ''
  const triggerTitle = locked
    ? t('model.locked')
    : pending
      ? t('model.switching')
      : label === ''
        ? t('model.select')
        : label
  return (
    <>
      <Tooltip label={triggerTitle} side="bottom" delayMs={300} maxWidth={280} portal>
        <button
          ref={triggerRef}
          type="button"
          className={css.trigger}
          disabled={locked}
          aria-label={t('model.select')}
          aria-haspopup="menu"
          aria-expanded={open}
          data-dsh-model-seat-trigger=""
          data-seat-tier={tier}
          data-locked={locked ? '' : undefined}
          data-pending={pending ? '' : undefined}
          onClick={() => {
            if (open) close()
            else show('idle')
          }}
        >
          <IconDataOutlineRegular size={16} className={css.triggerIcon} />
          <span className={css.triggerName} data-seat-trigger-name="">
            {label === '' ? '…' : label}
          </span>
          {pending ? (
            <span className={css.spinner} />
          ) : (
            <IconChevronDownOutlineRegular size={12} className={css.triggerChevron} />
          )}
        </button>
      </Tooltip>
      {open &&
        placement !== null &&
        createPortal(
          <MenuSurface
            ref={menuRef}
            className={css.menu}
            style={{
              left: placement.left,
              width: placement.width,
              maxHeight: placement.maxHeight,
              ...(placement.flip === 'up' ? { bottom: placement.bottom } : { top: placement.top }),
            }}
            role="dialog"
            aria-label={t('model.select')}
            tabIndex={-1}
            data-dsh-model-seat-menu=""
            data-flip={placement.flip}
            onKeyDown={onPanelKeyDown}
          >
            <div className={css.searchRow} data-seat-search={searchMode}>
              {searchMode === 'idle' ? (
                <button
                  type="button"
                  className={css.searchIdle}
                  aria-label={t('menu.searchAction')}
                  onClick={() => setSearchMode('input')}
                >
                  <IconSearchOutlineRegular size={14} className={css.searchIcon} />
                  <span className={css.searchHint}>{t('menu.search')}</span>
                  <kbd className={css.searchKey}>/</kbd>
                </button>
              ) : (
                <>
                  <IconSearchOutlineRegular size={14} className={css.searchIcon} />
                  <input
                    ref={searchRef}
                    type="text"
                    className={css.searchInput}
                    data-seat-search-input=""
                    value={query}
                    placeholder={t('menu.search')}
                    aria-label={t('menu.search')}
                    onChange={(event) => setQuery(event.target.value)}
                  />
                  <kbd className={css.searchKey}>/</kbd>
                </>
              )}
            </div>
            <div
              className={css.list}
              role="menu"
              aria-label={t('model.select')}
              onScroll={closeFlyout}
            >
              {loading && (
                <div className={css.loading} data-seat-loading="">
                  <span className={css.skeleton} />
                  <span className={css.skeleton} />
                  <span className={css.skeleton} />
                </div>
              )}
              {!loading && state.status !== 'error' && rows.length === 0 && (
                <p className={css.empty} role="status" data-seat-empty="">
                  {query.trim() === '' ? t('model.empty') : t('model.noMatch')}
                </p>
              )}
              {!loading &&
                rows.map((row) => {
                  if (row.kind === 'section') {
                    return (
                      <div key={row.id} className={css.section} role="presentation">
                        {row.label}
                      </div>
                    )
                  }
                  if (row.kind === 'provider') {
                    return (
                      <button
                        key={row.id}
                        ref={(element) => {
                          if (element === null) providerRefs.current.delete(row.id)
                          else providerRefs.current.set(row.id, element)
                        }}
                        type="button"
                        role="menuitem"
                        aria-haspopup="menu"
                        aria-expanded={flyout?.providerId === row.provider.id}
                        tabIndex={-1}
                        className={
                          highlight === row.id || flyout?.providerId === row.provider.id
                            ? `${css.row} ${css.rowActive}`
                            : css.row
                        }
                        data-seat-provider={row.provider.id}
                        data-seat-count={row.provider.models.length}
                        onMouseEnter={() => hoverProvider(row)}
                        onMouseLeave={scheduleClose}
                        onClick={() => {
                          setHighlight(row.id)
                          if (flyout?.providerId === row.provider.id) closeFlyout()
                          else openFlyout(row.provider.id, row.id)
                        }}
                      >
                        <span className={css.rowName}>{row.provider.name}</span>
                        <span className={css.rowMeta}>
                          {t('menu.providerCount', { count: row.provider.models.length })}
                        </span>
                        <IconChevronRightOutlineRegular size={12} className={css.rowTrail} />
                      </button>
                    )
                  }
                  return (
                    <ModelRowButton
                      key={row.id}
                      option={row.option}
                      kind={row.source}
                      active={highlight === row.id}
                      selected={selectedKey === row.id}
                      hint={
                        row.source === 'pinned'
                          ? t('menu.frequentHint')
                          : row.source === 'recent'
                            ? t('menu.recentHint')
                            : undefined
                      }
                      onHover={() => hoverOption(row.id)}
                      onChoose={() => choose(row.option)}
                    />
                  )
                })}
            </div>
            {(state.status === 'error' || error !== null) && (
              <div className={css.errorRow} role="status" data-seat-error="">
                <span className={css.errorText}>
                  {error ?? state.error ?? t('model.loadFailed')}
                </span>
                {state.status === 'error' && (
                  <button
                    type="button"
                    className={css.retry}
                    onClick={() => {
                      setError(null)
                      load()
                    }}
                  >
                    {t('model.retry')}
                  </button>
                )}
              </div>
            )}
          </MenuSurface>,
          document.body,
        )}
      {open &&
        flyout !== null &&
        flyoutProvider !== undefined &&
        createPortal(
          <MenuSurface
            ref={flyoutRef}
            className={css.flyout}
            style={{
              left: flyout.placement.left,
              top: flyout.placement.top,
              width: flyout.placement.width,
              maxHeight: flyout.placement.maxHeight,
            }}
            role="menu"
            aria-label={flyoutProvider.name}
            tabIndex={-1}
            data-seat-flyout={flyoutProvider.id}
            data-seat-side={flyout.placement.side}
            onKeyDown={onPanelKeyDown}
            onMouseEnter={cancelClose}
            onMouseLeave={scheduleClose}
          >
            {flyoutProvider.models.map((model) => {
              const key = optionKey(flyoutProvider.id, model.id)
              return (
                <ModelRowButton
                  key={key}
                  option={{ provider: flyoutProvider, model }}
                  kind="model"
                  active={flyout.highlight === key}
                  selected={selectedKey === key}
                  hint={undefined}
                  onHover={() => hoverFlyoutOption(key)}
                  onChoose={() => choose({ provider: flyoutProvider, model })}
                />
              )
            })}
          </MenuSurface>,
          document.body,
        )}
    </>
  )
}

/** 模型行：主面板的快捷区 / 平铺列表、二级浮层与搜索结果共用。 */
function ModelRowButton(props: {
  option: OptionRow
  kind: 'model' | 'pinned' | 'recent' | 'search'
  active: boolean
  selected: boolean
  hint: string | undefined
  onHover: () => void
  onChoose: () => void
}) {
  const { option, kind, active, selected, hint } = props
  return (
    <Tooltip label={hint ?? option.model.name} side="right" delayMs={400} maxWidth={280} portal>
      <button
        type="button"
        role="menuitemradio"
        aria-checked={selected}
        aria-description={hint}
        tabIndex={-1}
        className={active ? `${css.row} ${css.rowActive}` : css.row}
        data-seat-option={optionKey(option.provider.id, option.model.id)}
        data-seat-kind={kind}
        onMouseEnter={props.onHover}
        onClick={props.onChoose}
      >
        {kind === 'pinned' && <IconPinFillRegular size={12} className={css.rowIcon} />}
        {kind === 'recent' && <IconClockOutlineRegular size={12} className={css.rowIcon} />}
        <span className={css.rowName}>{option.model.name}</span>
        {kind === 'search' && (
          <span className={css.rowProvider} data-seat-provider-label="">
            {option.provider.name}
          </span>
        )}
        {selected && <IconCheckOutlineRegular size={14} className={css.rowCheck} />}
      </button>
    </Tooltip>
  )
}
