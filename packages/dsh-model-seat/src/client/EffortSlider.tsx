/**
 * 推理等级滑块（设计文档 §3.3 / §4 的 E 变体：柔和渐变）。
 *
 * 组件只做展示与局部交互：目录、提交（commit）与窄屏档位（tier）全部由容器注入，
 * 自身不碰会话 store / 槽位。状态机落在根节点的 data-seat-state 上（浏览器探针依赖）：
 * - idle：拖动 / ←→ 只改「预览下标」，视觉跟手但不写数据；
 * - pending：一次提交在途，thumb 呼吸半透明并锁定一切新输入；
 * - success：浮层「已设为：X」800ms，thumb 140ms 回落；
 * - failed：180ms 退回父级确认值 + 错误浮层 2.4s（不弹 Toast、不抖动）。
 */
import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type KeyboardEvent,
  type PointerEvent as ReactPointerEvent,
} from 'react'
import {
  IconCheckOutlineRegular,
  IconSlidersTwoOutlineRegular,
  Tooltip,
} from '@deepseek-ai/dsh-client-ui-primitives/client'
import type { ModelReasoningEffort } from '@deepseek-ai/dsh-api-settings-controller/types'
import { effortIndex, type SeatT, type SeatTier, type SelectOutcome } from './types.js'
import css from './effort.module.css'

/** 提交状态：落到根节点的 data-seat-state，浏览器探针按它断言。 */
type CommitStage = 'idle' | 'pending' | 'success' | 'failed'

/** 轨道端点余量：thumb 圆心只能落在 [6, W - 6]。 */
const INSET = 6
/** 键盘移级后停手 250ms 才提交一次（连按只走预览）。 */
const KEY_COMMIT_MS = 250
/** hover 300ms 才浮出等级名；键盘聚焦由 focus 事件直出，不走延迟。 */
const HOVER_POPOVER_MS = 300
/** 成功浮层 800ms、失败浮层 2.4s（设计文档 §4）。 */
const SUCCESS_POPOVER_MS = 800
const FAILED_POPOVER_MS = 2400

/** 轨道上某个比例的横向位置：0 → 6px，1 → W - 6px（百分比按轨道宽度解析）。 */
function travel(ratio: number): string {
  return `calc(${INSET}px + (100% - ${INSET * 2}px) * ${ratio})`
}

/** 清掉一个延迟任务并复位（键盘提交防抖 / hover 延迟 / 浮层停留）。 */
function clearTimer(ref: { current: number | null }): void {
  if (ref.current === null) return
  window.clearTimeout(ref.current)
  ref.current = null
}

/** 把未知异常收敛成一句可展示的原因。 */
function reasonText(reason: unknown): string {
  return reason instanceof Error ? reason.message : String(reason)
}

/** 等级滑块属性：数据面全部来自容器，组件只回传一次提交。 */
export interface EffortSliderProps {
  /** 目录声明的全部推理等级（下标即强弱序，0 最弱）。 */
  efforts: readonly ModelReasoningEffort[]
  /** 服务端已确认的当前等级 id；父级在提交成功后随 store 更新。 */
  valueId: string | undefined
  /** 当前会话不可切换（owner.locked）。 */
  locked: boolean
  /** 工具行宽度档位：compact（<420）退成图标按钮 + 等级弹层。 */
  tier: SeatTier
  /** 提交一次等级；undefined 或 { ok: true } 成功，{ ok: false } 失败需回滚。 */
  commit: (effort: ModelReasoningEffort) => Promise<SelectOutcome | undefined>
  /** 本插件命名空间的文案函数。 */
  t: SeatT
}

/**
 * 推理等级滑块。父级已挡掉「不足以选择」的模型，这里仍然安全返回 null。
 * @param props - 等级列表、已确认值、锁定 / 档位与提交函数。
 */
export function EffortSlider(props: EffortSliderProps) {
  if (props.efforts.length < 2) return null
  return <EffortSliderView {...props} />
}

/** 有档位可选时的滑块本体（hooks 全部在这里，主体按档位分叉渲染）。 */
function EffortSliderView({ efforts, valueId, locked, tier, commit, t }: EffortSliderProps) {
  const lastIndex = efforts.length - 1
  const committedIndex = effortIndex(efforts, valueId)
  const [preview, setPreview] = useState<number | null>(null)
  const [stage, setStage] = useState<CommitStage>('idle')
  const [message, setMessage] = useState<string | null>(null)
  const [dragging, setDragging] = useState(false)
  const [hoverOpen, setHoverOpen] = useState(false)
  const [focusOpen, setFocusOpen] = useState(false)
  // 指针悬停的档位：各模型的等级名不同，只有悬停对应 dot 才能看出这一档叫什么。
  const [hoverIndex, setHoverIndex] = useState<number | null>(null)
  const [listOpen, setListOpen] = useState(false)
  const trackRef = useRef<HTMLDivElement | null>(null)
  const popoverRef = useRef<HTMLSpanElement | null>(null)
  const listRef = useRef<HTMLDivElement | null>(null)
  const compactRef = useRef<HTMLButtonElement | null>(null)
  const commitTimer = useRef<number | null>(null)
  const hoverTimer = useRef<number | null>(null)
  const flashTimer = useRef<number | null>(null)
  const queued = useRef<number | null>(null)
  const ticket = useRef(0)
  const busy = stage === 'pending'
  // 锁定或提交中一律只显示已确认值：交互入口在下面各处提前 return。
  const activeIndex = locked ? committedIndex : (preview ?? committedIndex)
  const activeName = efforts[activeIndex]?.name ?? ''
  const ratio = activeIndex / lastIndex

  /** 提交一次等级：成功进 success，失败退回父级确认值（组件不写数据面）。 */
  const submit = useCallback(
    (index: number) => {
      const effort = efforts[index]
      if (effort === undefined || locked) return
      clearTimer(commitTimer)
      clearTimer(flashTimer)
      setPreview(index)
      setMessage(null)
      setStage('pending')
      const mine = ++ticket.current
      const fail = (reason: string) => {
        if (mine !== ticket.current) return
        // 失败：立刻退回父级确认值，180ms 位移过渡交给 CSS（不抖动、不弹 Toast）。
        setPreview(null)
        setStage('failed')
        setMessage(t('effort.failed', { message: reason }))
        flashTimer.current = window.setTimeout(() => {
          setStage('idle')
          setMessage(null)
        }, FAILED_POPOVER_MS)
      }
      void commit(effort).then(
        (outcome) => {
          if (mine !== ticket.current) return
          if (outcome !== undefined && !outcome.ok) {
            fail(outcome.error.message)
            return
          }
          setStage('success')
          setMessage(t('effort.confirmed', { name: effort.name }))
          flashTimer.current = window.setTimeout(() => {
            setStage('idle')
            setMessage(null)
          }, SUCCESS_POPOVER_MS)
        },
        (reason: unknown) => fail(reasonText(reason)),
      )
    },
    [commit, efforts, locked, t],
  )

  // 服务端确认值一变（本次提交落地 / 外部换模型）：丢弃任何陈旧预览。
  const lastValue = useRef(valueId)
  useEffect(() => {
    if (lastValue.current === valueId) return
    lastValue.current = valueId
    setPreview(null)
  }, [valueId])

  // 锁定：收起浮层与弹层，清掉未提交的键盘预览。
  useEffect(() => {
    if (!locked) return
    clearTimer(commitTimer)
    queued.current = null
    setPreview(null)
    setListOpen(false)
  }, [locked])

  // 离开 compact 档：等级弹层不能继续留在 DOM 里。
  useEffect(() => {
    if (tier === 'compact') return
    setListOpen(false)
  }, [tier])

  // 卸载：清掉全部延迟任务。
  useEffect(
    () => () => {
      clearTimer(commitTimer)
      clearTimer(hoverTimer)
      clearTimer(flashTimer)
    },
    [],
  )

  // 等级弹层：点外部关闭（捕获阶段，先于内部点击）。
  useEffect(() => {
    if (!listOpen) return
    const onPointerDown = (event: PointerEvent) => {
      const target = event.target
      if (!(target instanceof Node)) return
      if (listRef.current?.contains(target) === true) return
      if (compactRef.current?.contains(target) === true) return
      setListOpen(false)
    }
    document.addEventListener('pointerdown', onPointerDown, true)
    return () => document.removeEventListener('pointerdown', onPointerDown, true)
  }, [listOpen])

  // 打开等级弹层：聚焦当前项，↑↓ 可直接选。
  useEffect(() => {
    if (!listOpen) return
    const timer = window.setTimeout(() => {
      const row = listRef.current?.querySelector('[data-seat-effort-option][aria-selected="true"]')
      if (row instanceof HTMLElement) row.focus()
    }, 0)
    return () => window.clearTimeout(timer)
  }, [listOpen])

  /** 指针横坐标 → 最近的档位下标（有效范围 [6, W - 6]）。 */
  const indexAt = (clientX: number): number => {
    const rect = trackRef.current?.getBoundingClientRect()
    if (rect === undefined || rect.width <= INSET * 2) return committedIndex
    const share = (clientX - rect.left - INSET) / (rect.width - INSET * 2)
    return Math.min(lastIndex, Math.max(0, Math.round(share * lastIndex)))
  }

  /** 按下即预览（0ms 跟手），松手才提交一次；提交中不接新拖动。 */
  const onPointerDown = (event: ReactPointerEvent<HTMLDivElement>) => {
    if (locked || busy) return
    clearTimer(commitTimer)
    queued.current = null
    setHoverIndex(null)
    event.currentTarget.setPointerCapture(event.pointerId)
    setDragging(true)
    setListOpen(false)
    setPreview(indexAt(event.clientX))
  }

  const onPointerMove = (event: ReactPointerEvent<HTMLDivElement>) => {
    const index = indexAt(event.clientX)
    if (!dragging) {
      // 只是悬停：不改选中值，只把指针所在档位报给浮层。
      if (!locked && !busy) setHoverIndex(index)
      return
    }
    setPreview(index)
  }

  const onPointerUp = (event: ReactPointerEvent<HTMLDivElement>) => {
    if (!dragging) return
    setDragging(false)
    const index = indexAt(event.clientX)
    setHoverIndex(locked ? null : index)
    if (index === committedIndex) {
      setPreview(null)
      return
    }
    submit(index)
  }

  const onPointerCancel = () => {
    if (!dragging) return
    setDragging(false)
    setPreview(null)
    setHoverIndex(null)
  }

  /** 键盘：←/→（↑/↓）移一级停手 250ms 提交、Home/End 立即提交、Enter 立即提交、Esc 取消预览。 */
  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    if (locked || busy) return
    const from = preview ?? committedIndex
    const step =
      event.key === 'ArrowRight' || event.key === 'ArrowUp'
        ? 1
        : event.key === 'ArrowLeft' || event.key === 'ArrowDown'
          ? -1
          : 0
    if (step !== 0) {
      event.preventDefault()
      const next = Math.min(lastIndex, Math.max(0, from + step))
      if (next === from) return
      setPreview(next)
      queued.current = next
      clearTimer(commitTimer)
      commitTimer.current = window.setTimeout(() => {
        const target = queued.current
        queued.current = null
        if (target !== null) submit(target)
      }, KEY_COMMIT_MS)
      return
    }
    if (event.key === 'Home' || event.key === 'End') {
      event.preventDefault()
      const target = event.key === 'Home' ? 0 : lastIndex
      if (target === from) return
      queued.current = null
      clearTimer(commitTimer)
      submit(target)
      return
    }
    if (event.key === 'Enter') {
      if (preview === null || preview === committedIndex) return
      event.preventDefault()
      queued.current = null
      clearTimer(commitTimer)
      submit(preview)
      return
    }
    if (event.key === 'Escape' && preview !== null) {
      event.preventDefault()
      queued.current = null
      clearTimer(commitTimer)
      setPreview(null)
    }
  }

  /** 打开 / 收起 compact 档的等级弹层（锁定与提交中不响应）。 */
  const toggleList = () => {
    if (locked || busy) return
    setListOpen((open) => !open)
  }

  /** compact 档选中一项：立即提交并收起。 */
  const choose = (index: number) => {
    setListOpen(false)
    compactRef.current?.focus()
    if (index === committedIndex) return
    submit(index)
  }

  /** 弹层内键盘：Esc 关闭并还原焦点，↑↓ 在行间移动（Enter/Space 走按钮原生行为）。 */
  const onListKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    if (event.key === 'Escape') {
      event.preventDefault()
      setListOpen(false)
      compactRef.current?.focus()
      return
    }
    if (event.key !== 'ArrowDown' && event.key !== 'ArrowUp') return
    event.preventDefault()
    const container = listRef.current
    if (container === null) return
    const rows = Array.from(
      container.querySelectorAll<HTMLButtonElement>('[data-seat-effort-option]'),
    )
    if (rows.length === 0) return
    const at = rows.findIndex((row) => row === document.activeElement)
    const step = event.key === 'ArrowDown' ? 1 : -1
    rows[(at + step + rows.length) % rows.length]?.focus()
  }

  const onEnter = () => {
    if (locked || listOpen) return
    clearTimer(hoverTimer)
    hoverTimer.current = window.setTimeout(() => setHoverOpen(true), HOVER_POPOVER_MS)
  }

  const onLeave = () => {
    clearTimer(hoverTimer)
    setHoverOpen(false)
    setHoverIndex(null)
  }

  const rootClass = dragging ? `${css.effort} ${css.dragging}` : css.effort
  const popoverClass = stage === 'failed' ? `${css.popover} ${css.popoverFailed}` : css.popover
  // 浮层：状态文案优先；悬停时显示指针所在档位名（拖动/聚焦/提交中退回当前等级名）。
  const hoveredName = dragging || hoverIndex === null ? undefined : efforts[hoverIndex]?.name
  const popoverOpen = !listOpen && (message !== null || dragging || hoverOpen || focusOpen || busy)
  // 浮层跟着所在档位走（悬停的 dot / 当前 thumb），按实测宽度夹在轨道内；
  // 状态文案（成功 / 失败）不指向某一档，仍居中显示在控件上方。
  const [popoverLeft, setPopoverLeft] = useState<number | null>(null)
  useLayoutEffect(() => {
    const node = popoverRef.current
    const track = trackRef.current
    if (!popoverOpen || message !== null || node === null || track === null) {
      setPopoverLeft(null)
      return
    }
    const width = track.getBoundingClientRect().width
    if (width <= INSET * 2) return
    const anchor = INSET + ((width - INSET * 2) * (hoverIndex ?? activeIndex)) / lastIndex
    const half = node.getBoundingClientRect().width / 2
    setPopoverLeft(half * 2 >= width ? width / 2 : Math.min(width - half, Math.max(half, anchor)))
  }, [popoverOpen, message, hoverIndex, activeIndex, lastIndex])
  const popover = popoverOpen ? (
    <span
      ref={popoverRef}
      className={popoverClass}
      data-seat-effort-popover=""
      role={message === null ? undefined : 'status'}
      style={popoverLeft === null ? undefined : { left: popoverLeft }}
    >
      {message ?? (hoveredName === undefined || hoveredName === '' ? activeName : hoveredName)}
    </span>
  ) : null
  const stateText = t('effort.count', { index: activeIndex + 1, total: efforts.length })

  return (
    <Tooltip
      label={t('effort.locked')}
      disabled={!locked}
      side="top"
      delayMs={200}
      maxWidth={280}
      portal
    >
      <div
        className={rootClass}
        data-dsh-model-seat-effort=""
        data-seat-tier={tier}
        data-seat-state={stage}
        data-locked={locked ? '' : undefined}
        onPointerEnter={onEnter}
        onPointerLeave={onLeave}
        onFocus={() => setFocusOpen(true)}
        onBlur={() => setFocusOpen(false)}
      >
        {tier === 'compact' ? (
          <>
            <button
              ref={compactRef}
              type="button"
              className={css.compact}
              data-seat-effort-compact=""
              aria-haspopup="listbox"
              aria-expanded={listOpen}
              aria-label={t('effort.label')}
              aria-disabled={locked || busy}
              disabled={locked}
              onClick={toggleList}
            >
              <IconSlidersTwoOutlineRegular size={14} aria-hidden="true" />
            </button>
            {popover}
          </>
        ) : (
          <>
            <div className={css.rail}>
              <div
                ref={trackRef}
                className={css.track}
                role="slider"
                aria-orientation="horizontal"
                aria-label={t('effort.label')}
                aria-valuemin={0}
                aria-valuemax={lastIndex}
                aria-valuenow={activeIndex}
                aria-valuetext={activeName}
                aria-disabled={locked || busy}
                tabIndex={locked || busy ? -1 : 0}
                data-seat-effort-track=""
                onKeyDown={onKeyDown}
                onPointerDown={onPointerDown}
                onPointerMove={onPointerMove}
                onPointerUp={onPointerUp}
                onPointerCancel={onPointerCancel}
              >
                <span className={css.trackBase} aria-hidden="true" />
                <span
                  className={css.trackFill}
                  style={{ width: travel(ratio) }}
                  aria-hidden="true"
                />
                {efforts.map((effort, index) => (
                  <span
                    key={effort.id}
                    className={index === activeIndex ? `${css.tick} ${css.tickCurrent}` : css.tick}
                    style={{ left: travel(index / lastIndex) }}
                    aria-hidden="true"
                  />
                ))}
                {dragging && preview !== null && preview !== committedIndex && (
                  <span
                    className={css.ghost}
                    style={{ left: travel(committedIndex / lastIndex) }}
                    aria-hidden="true"
                  />
                )}
                <span className={css.thumb} style={{ left: travel(ratio) }} aria-hidden="true" />
              </div>
              {popover}
            </div>
            <span className={css.count} data-seat-effort-count="">
              {stateText}
            </span>
          </>
        )}
        {tier === 'compact' && listOpen && (
          <div
            ref={listRef}
            className={css.list}
            data-seat-effort-list=""
            role="listbox"
            aria-label={t('effort.label')}
            onKeyDown={onListKeyDown}
          >
            {efforts.map((effort, index) => (
              <button
                key={effort.id}
                type="button"
                role="option"
                aria-selected={index === activeIndex}
                className={
                  index === activeIndex
                    ? `${css.listOption} ${css.listOptionCurrent}`
                    : css.listOption
                }
                data-seat-effort-option={effort.id}
                onClick={() => choose(index)}
              >
                <span className={css.listOptionName}>{effort.name}</span>
                {index === activeIndex && (
                  <IconCheckOutlineRegular
                    size={12}
                    aria-hidden="true"
                    className={css.listOptionCheck}
                  />
                )}
              </button>
            ))}
          </div>
        )}
      </div>
    </Tooltip>
  )
}
