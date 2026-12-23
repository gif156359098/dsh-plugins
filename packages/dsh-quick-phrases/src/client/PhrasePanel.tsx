/**
 * 快捷短语浮层（conversation.input.overlay）。
 *
 * 官方契约：docked composer 会裁剪浮层，所有 fixed overlay 必须 portal 到
 * document.body（见 slots.d.ts 注释）。这里 createPortal 到 body，并以 composer
 * 卡面为锚点定位在它上方：宽度与 composer 完全一致，向上留 4px，与官方 @ 面板同形。
 *
 * 外观严格按官方 MenuView / Menu / MenuGroup / MenuItemButton 的排版口径：
 * 卡面用官方 MenuSurface，行用官方 MenuItemButton，分组标题用官方 MenuGroup；
 * 只额外承载搜索行、状态提示与固定 footer。
 *
 * 键盘：↑↓ 循环高亮、↵ 执行当前行（按单条覆盖或全局默认）、Ctrl/⌘+↵ 发送、
 * Esc 关闭。搜索输入框保持焦点，行只用鼠标/键盘高亮。
 */
import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
  type KeyboardEvent as ReactKeyboardEvent,
} from 'react'
import { createPortal } from 'react-dom'
import {
  Button,
  IconSearchOutlineRegular,
  IconSlidersTwoOutlineRegular,
  Input,
  MenuGroup,
  MenuItemButton,
  MenuSurface,
  Tooltip,
} from '@deepseek-ai/dsh-client-ui-primitives/client'
import type { InputActions, InputState } from '@deepseek-ai/dsh-client-ui-conversation/client'
import type { ConfigForm } from '@deepseek-ai/dsh-client-ui-settings/client'
import type { PhraseAction } from '../data.js'
import { getConfig, type ApiResult, type QuickPhrasesPayload } from './config-api.js'
import type { PhrasePanelBus } from './panel-bus.js'
import { executePhrase, pickPhraseAction } from './run-phrase.js'
import { DEFAULT_SETTINGS } from './settings.js'
import { ManageDialog } from './ManageDialog.jsx'
import styles from './panel.module.css'

export interface PhrasePanelProps {
  bus: PhrasePanelBus
  sessionId: string
  t: (key: string) => string
  useInput: <T>(selector: (state: InputState) => T) => T
  inputActions: InputActions
  settings: ConfigForm<unknown>
  /**
   * 面板打开、焦点即将被搜索框抢走时记下 composer 的 caret。
   * 由 index.ts 注入（caret-memory.ts），面板不自己碰会话作用域。
   */
  rememberCaret: () => void
  /**
   * 关闭面板后把键盘交还给 composer，并保留它上次持有的 caret。
   * 由 index.ts 注入（内部先恢复 Range、再走官方 SessionInput.focus()）。
   */
  focusComposer: () => void
}

interface Row {
  key: string
  kind: 'phrase' | 'candidate'
  text: string
  action?: PhraseAction
  count?: number
}

/** 骨架行的宽度节奏：让加载态看起来像即将出现的短语行，而不是一条灰色空块。 */
const SKELETON_WIDTHS = ['62%', '43%', '71%', '51%', '66%', '47%', '58%']

/**
 * 短语库是全局配置。面板每次打开都重新拉取，若无缓存会先出现空白/“载入中”
 * 再突然变成列表，即用户看到的闪烁。这里做进程内 SWR 缓存：
 * - 首次无缓存：渲染骨架屏占位；
 * - 已有缓存：打开即渲染旧数据，同时后台刷新，不闪骨架；
 * - 并发打开多个会话：共享同一个请求。
 */
let cachedPayload: QuickPhrasesPayload | null = null
let pendingLoad: Promise<ApiResult<QuickPhrasesPayload>> | null = null

function loadConfig(): Promise<ApiResult<QuickPhrasesPayload>> {
  if (pendingLoad === null) {
    pendingLoad = getConfig()
      .then((result) => {
        if (result.ok) cachedPayload = result.value
        return result
      })
      .finally(() => {
        pendingLoad = null
      })
  }
  return pendingLoad
}

export function PhrasePanel({
  bus,
  sessionId,
  t,
  useInput,
  inputActions,
  settings,
  rememberCaret,
  focusComposer,
}: PhrasePanelProps) {
  const state = useSyncExternalStore(
    (listener) => bus.subscribe(listener),
    () => bus.get(sessionId),
  )
  const phase = useInput((s) => s.phase)
  const open = state.open

  const [payload, setPayload] = useState<QuickPhrasesPayload | null>(cachedPayload)
  const [status, setStatus] = useState<'idle' | 'loading' | 'ready' | 'error'>(
    cachedPayload === null ? 'idle' : 'ready',
  )
  const [query, setQuery] = useState('')
  const [highlight, setHighlight] = useState(0)
  const [manageOpen, setManageOpen] = useState(false)
  const [notice, setNotice] = useState('')
  const capturedSpan = useRef<ReturnType<InputActions['captureInsertion']> | null>(null)
  const inputRef = useRef<HTMLInputElement>(null)
  const panelRef = useRef<HTMLDivElement>(null)

  const readSettings = useMemo(() => settings.getSnapshot.bind(settings), [settings])

  const defaultAction = (): PhraseAction => {
    try {
      const value = readSettings().value as { defaultAction?: unknown } | undefined
      return value?.defaultAction === 'send' ? 'send' : DEFAULT_SETTINGS.defaultAction
    } catch {
      return DEFAULT_SETTINGS.defaultAction
    }
  }

  const miningLimit = (): number => {
    try {
      const value = readSettings().value as { miningLimit?: unknown } | undefined
      const limit = Number(value?.miningLimit)
      return Number.isFinite(limit) && limit > 0 ? limit : DEFAULT_SETTINGS.miningLimit
    } catch {
      return DEFAULT_SETTINGS.miningLimit
    }
  }

  const load = useCallback(async () => {
    // 有缓存时不进入 loading 态：旧数据直接上屏，刷新在后台完成（SWR），
    // 避免每次打开都先闪一下骨架。只有首次加载才显示骨架屏。
    if (cachedPayload === null) setStatus('loading')
    const result = await loadConfig()
    if (result.ok) {
      setPayload(result.value)
      setStatus('ready')
    } else if (cachedPayload === null) {
      setStatus('error')
    }
  }, [])

  // 组件挂载后预热一次：用户点开面板时数据通常已经就绪，
  // 慢网络/冷启动时才落到骨架屏。
  useEffect(() => {
    if (cachedPayload !== null) {
      setPayload(cachedPayload)
      setStatus('ready')
      return
    }
    void load()
  }, [load])

  // 打开时记录插入点并拉取数据；关闭时清空搜索。
  useEffect(() => {
    if (!open) {
      setQuery('')
      setHighlight(0)
      setNotice('')
      return
    }
    capturedSpan.current = inputActions.captureInsertion()
    // 必须赶在下面那个 setTimeout 把焦点搬到搜索框之前抓：一旦焦点走了，
    // DOM 选区就落到面板上，composer 的 Range 再也读不回来。
    rememberCaret()
    void load()
    const timer = setTimeout(() => inputRef.current?.focus(), 0)
    return () => clearTimeout(timer)
  }, [open, inputActions, load, rememberCaret])

  // 点击面板与工具行按钮之外关闭。
  // 管理对话框由官方 Modal portal 到 body，DOM 上不在 panelRef 里；点击它会冒泡到
  // document 并命中这里的“外部点击”，把面板连同 Modal 一起卸载。因此 Modal 打开期间
  // 一律不响应外部关闭，交给 Modal 自己的遮罩/Esc 关闭，面板留在原地。
  useEffect(() => {
    if (!open) return
    const onPointerDown = (event: PointerEvent) => {
      const target = event.target
      if (!(target instanceof Node)) return
      if (panelRef.current?.contains(target)) return
      if (target instanceof Element && target.closest('[data-quick-phrases-trigger]')) return
      if (target instanceof Element && target.closest('[role="dialog"]')) return
      // 用 DOM 事实判断 Modal 是否还挂着，而不是依赖 manageOpen 状态的 effect 时序：
      // 只要管理 Modal 存在，任何外部 pointerdown 都交给 Modal 自己处理，避免连带卸载面板。
      if (document.querySelector('[data-quick-phrases-manage-dialog]') !== null) return
      bus.set(sessionId, false)
    }
    document.addEventListener('pointerdown', onPointerDown, true)
    return () => document.removeEventListener('pointerdown', onPointerDown, true)
  }, [open, bus, sessionId])

  const rows = useMemo<Row[]>(() => {
    const needle = query.trim().toLowerCase()
    const match = (text: string) => needle === '' || text.toLowerCase().includes(needle)
    const out: Row[] = []
    for (const phrase of payload?.phrases ?? []) {
      if (!match(phrase.text)) continue
      out.push({ key: `p:${phrase.id}`, kind: 'phrase', text: phrase.text, action: phrase.action })
    }
    for (const candidate of payload?.candidates ?? []) {
      if (!match(candidate.text)) continue
      out.push({
        key: `m:${candidate.text}`,
        kind: 'candidate',
        text: candidate.text,
        count: candidate.count,
      })
    }
    return out
  }, [payload, query])

  useEffect(() => {
    if (highlight >= rows.length) setHighlight(rows.length > 0 ? 0 : 0)
  }, [rows.length, highlight])

  // 键盘高亮移动时把当前行滚进可视区（面板自身滚动，不惊动页面）。
  useEffect(() => {
    if (!open) return
    const active = panelRef.current?.querySelector<HTMLElement>('[data-active="true"]')
    active?.scrollIntoView({ block: 'nearest' })
  }, [open, highlight])

  const close = useCallback(() => {
    setNotice('')
    bus.set(sessionId, false)
    // 等面板卸载后再交还键盘：此时搜索框已经不再持有焦点，才谈得上把 caret 放回
    // composer（focusComposer 内部会先恢复打开前的 Range，再走官方 focus()）。
    setTimeout(focusComposer, 0)
  }, [bus, sessionId, focusComposer])

  const run = useCallback(
    (row: Row, mode: 'insert' | 'send') => {
      const outcome = executePhrase({
        phase,
        text: row.text,
        mode,
        span: capturedSpan.current,
        captureInsertion: () => inputActions.captureInsertion(),
        insertText: (text, span) => inputActions.insertText(text, span),
        submit: () => inputActions.submit(),
      })
      if (outcome === 'busy') {
        setNotice(t('panel.busy'))
        return
      }
      if (outcome === 'insert-failed') {
        setNotice(t('panel.insertFailed'))
        return
      }
      close()
    },
    [phase, inputActions, close, t],
  )

  const runRow = useCallback(
    (row: Row) => {
      // defaultAction 每次调用都读最新设置快照，故这里不必因设置变化重建闭包。
      run(row, pickPhraseAction(row.action, defaultAction()))
    },
    [run],
  )

  const onSearchKeyDown = (event: ReactKeyboardEvent<HTMLInputElement>) => {
    if (event.nativeEvent.isComposing || event.keyCode === 229) return
    if (event.key === 'ArrowDown') {
      event.preventDefault()
      if (rows.length > 0) setHighlight((value) => (value + 1) % rows.length)
      return
    }
    if (event.key === 'ArrowUp') {
      event.preventDefault()
      if (rows.length > 0) setHighlight((value) => (value - 1 + rows.length) % rows.length)
      return
    }
    if (event.key === 'Enter') {
      event.preventDefault()
      const row = rows[highlight]
      if (row === undefined) return
      if (event.ctrlKey || event.metaKey) run(row, 'send')
      else runRow(row)
      return
    }
    if (event.key === 'Escape') {
      event.preventDefault()
      close()
    }
  }

  if (!open) return null

  // 首次加载（没有缓存）用骨架屏占位；错误态让位给重试提示。
  const loading = payload === null && status !== 'error'

  // 对齐官方 @ 面板：以 composer 卡面为锚点，宽度与 composer 完全一致，向上留 4px。
  // 触发按钮的 rect（state.anchor）只作为拿不到 composer 时的兜底。
  const host =
    typeof document === 'undefined'
      ? null
      : document.querySelector<HTMLElement>('[data-composer-card]')
  const rect = host?.getBoundingClientRect() ?? state.anchor
  const viewportWidth = typeof window === 'undefined' ? 1280 : window.innerWidth
  const viewportHeight = typeof window === 'undefined' ? 800 : window.innerHeight
  const width = rect === null ? 440 : Math.min(rect.width, viewportWidth - 16)
  const left =
    rect === null ? 16 : Math.min(Math.max(8, rect.left), Math.max(8, viewportWidth - width - 8))
  const spaceAbove = rect === null ? viewportHeight / 2 : rect.top
  const placeAbove = spaceAbove > 320
  const position = placeAbove
    ? { left, bottom: rect === null ? 48 : viewportHeight - rect.top + 4 }
    : { left, top: rect === null ? 48 : rect.bottom + 4 }
  // 官方 @ 面板向上开时给窗口顶部（标题栏 + header）预留 88px，超出后列表自身滚动。
  const maxHeight = Math.max(
    200,
    Math.min(560, (placeAbove ? spaceAbove : viewportHeight - (rect?.bottom ?? 0)) - 88),
  )

  const groups: { label: string; rows: Row[] }[] = [
    {
      label: t('panel.group.mine'),
      rows: rows.filter((row) => row.kind === 'phrase'),
    },
    {
      label:
        t('panel.group.mined') + ' · ' + t('panel.group.top').replace('{n}', String(miningLimit())),
      rows: rows.filter((row) => row.kind === 'candidate'),
    },
  ].filter((group) => group.rows.length > 0)

  return createPortal(
    <div
      ref={panelRef}
      className={styles.layer}
      style={position}
      data-quick-phrases-panel=""
      data-manage-open={manageOpen ? 'true' : undefined}
    >
      <MenuSurface className={styles.panel} style={{ width, maxHeight }}>
        <div className={styles.search}>
          <Input
            ref={inputRef}
            className={styles.searchInput}
            value={query}
            placeholder={t('panel.search')}
            aria-label={t('panel.search')}
            icon={<IconSearchOutlineRegular size={16} />}
            onChange={(event) => {
              setQuery(event.currentTarget.value)
              setHighlight(0)
            }}
            onKeyDown={onSearchKeyDown}
          />
          <Tooltip label={t('panel.settings')} side="bottom" portal>
            <Button
              size="sm"
              variant="ghost"
              className={styles.gear}
              icon={<IconSlidersTwoOutlineRegular size={16} />}
              aria-label={t('panel.settings')}
              data-quick-phrases-manage=""
              onClick={() => setManageOpen(true)}
            />
          </Tooltip>
        </div>
        <div
          className={styles.viewport}
          role="menu"
          aria-label={t('button.label')}
          aria-busy={loading}
        >
          {loading && (
            <div
              className={styles.skeleton}
              data-quick-phrases-skeleton=""
              role="status"
              aria-label={t('panel.loading')}
            >
              <span className={styles.skeletonHeading} />
              {SKELETON_WIDTHS.slice(0, 4).map((width, index) => (
                <div className={styles.skeletonRow} key={'skeleton-a-' + index}>
                  <span className={styles.skeletonBar} style={{ width }} />
                </div>
              ))}
              <span className={`${styles.skeletonHeading} ${styles.skeletonHeadingMined}`} />
              {SKELETON_WIDTHS.slice(4).map((width, index) => (
                <div className={styles.skeletonRow} key={'skeleton-b-' + index}>
                  <span className={styles.skeletonBar} style={{ width }} />
                </div>
              ))}
            </div>
          )}
          {status === 'error' && (
            <div className={styles.status}>
              {t('panel.loadFailed')}{' '}
              <Button size="sm" variant="ghost" onClick={() => void load()}>
                {t('panel.retry')}
              </Button>
            </div>
          )}
          {status === 'ready' && rows.length === 0 && (
            <div className={styles.status}>
              {query.trim() === '' ? t('panel.empty') : t('panel.emptySearch')}
            </div>
          )}
          {status === 'ready' &&
            groups.map((group) => (
              <MenuGroup label={group.label} key={group.label}>
                {group.rows.map((row) => {
                  const index = rows.indexOf(row)
                  const send = pickPhraseAction(row.action, defaultAction()) === 'send'
                  return (
                    <div
                      key={row.key}
                      className={styles.row}
                      data-active={index === highlight}
                      data-quick-phrases-row={row.kind}
                      onMouseEnter={() => setHighlight(index)}
                    >
                      <MenuItemButton disabled={phase !== 'plain'} onSelect={() => runRow(row)}>
                        <span className={styles.rowContent}>
                          <span className={styles.rowText}>{row.text}</span>
                          {row.kind === 'candidate' && row.count !== undefined && (
                            <span className={styles.count}>{'×' + row.count}</span>
                          )}
                          {send && (
                            <span className={styles.sendBadge}>{t('panel.badge.send')}</span>
                          )}
                        </span>
                      </MenuItemButton>
                    </div>
                  )
                })}
              </MenuGroup>
            ))}
        </div>
        {notice !== '' && <div className={styles.notice}>{notice}</div>}
        <div className={styles.footer}>
          <span className={styles.hint}>{t('panel.hint')}</span>
          <span className={styles.hint}>{t('panel.hintEsc')}</span>
        </div>
      </MenuSurface>
      {manageOpen && (
        <ManageDialog
          open={manageOpen}
          onClose={() => {
            setManageOpen(false)
            void load()
          }}
          t={t}
          settings={settings}
        />
      )}
    </div>,
    document.body,
  )
}
