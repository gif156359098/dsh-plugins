import { memo, useEffect, useRef, useState } from 'react'
import type { TimelineEntry } from './timeline-model.js'
import styles from './rail.module.css'

export interface TimelineRailProps {
  entries: readonly TimelineEntry[]
  currentSeq: number | null
  side: 'left' | 'right'
  hidden: boolean
  t: (key: string, params?: Record<string, unknown>) => string
  onJump: (seq: number) => void
}

/** 悬停延迟（ms）：离开竖轨/面板后延迟关闭，避免闪烁。 */
const CLOSE_DELAY = 150
/** 消息超过该条数时展开面板固定 240px 宽（官网行为，否则宽度自适应）。 */
const WRAP_MAX_THRESHOLD = 8

/** 单个消息项：memo 化后仅在 isCurrent/entry 变化时重渲染——滚动时只有
    高亮切换的那 1 条重渲染，长会话（上千条）下其余项全部跳过。 */
const TimelineTick = memo(function TimelineTick({
  entry,
  ordinal,
  isCurrent,
  side,
  t,
  onJump,
}: {
  entry: TimelineEntry
  ordinal: number
  isCurrent: boolean
  side: 'left' | 'right'
  t: (key: string, params?: Record<string, unknown>) => string
  onJump: (seq: number) => void
}) {
  return (
    <button
      type="button"
      data-tick=""
      aria-label={t('rail.jumpAria', { n: ordinal })}
      className={[
        styles.item,
        side === 'left' ? styles.itemLeft : '',
        isCurrent ? styles.itemActive : '',
      ]
        .filter(Boolean)
        .join(' ')}
      onClick={() => onJump(entry.seq)}
      onKeyDown={(ev) => {
        if (ev.key === 'Enter') {
          // 阻止原生按钮的合成 click，避免 Enter 双触发 onJump
          ev.preventDefault()
          onJump(entry.seq)
        }
      }}
    >
      {/* 预览文字显隐由 CSS 组合选择器控制（.wrapShow .title）——不把 open
          传进 memo 组件，hover 展开不触发 tick 重渲染 */}
      <span className={styles.title}>
        {entry.preview.length > 0 ? entry.preview : `#${entry.seq}`}
      </span>
      <span className={styles.ind} aria-hidden="true">
        <span className={styles.line} />
      </span>
    </button>
  )
})

/**
 * 时间线竖轨：官网 ScrollNav 结构——折叠态为毛玻璃胶囊 + 等距短横线
 * （每条用户消息一条），悬停/聚焦展开面板、预览文字渐显，当前阅读位置
 * 高亮（品牌蓝 + 横线放大）。经 wiring 挂到对话输出容器（[data-chat-flow]）
 * 内（挂载点 fixed 悬浮于视口，随官方「对话/轨迹/记忆」view 切换而隐藏/
 * 重建），层级低于全局面板（z-index 8 < overlayLayer 20）。
 *
 * 性能设计：memo 化 + 稳定 props（entries 由 controller 引用缓存、onJump/t
 * 为 wiring 稳定引用）——流式输出期间（entries/currentSeq 未变）整轨跳过
 * 重渲染；currentSeq 变化时仅高亮项重渲染。面板显隐由 hover 与键盘焦点
 * 共同驱动（WCAG 1.4.13：内容在 hover 或 focus 时均可见）。
 */
export const TimelineRail = memo(function TimelineRail({
  entries,
  currentSeq,
  side,
  hidden,
  t,
  onJump,
}: TimelineRailProps) {
  const [open, setOpen] = useState(false)
  const timer = useRef<number | null>(null)
  const railRef = useRef<HTMLElement | null>(null)

  const scheduleClose = () => {
    if (timer.current !== null) window.clearTimeout(timer.current)
    timer.current = window.setTimeout(() => {
      // 焦点仍在 rail 内（键盘用户 Tab 到 tick / 鼠标点过 tick）：保持展开，
      // 预览文字继续可见（WCAG 1.4.13 内容在 hover/focus 时均可见）
      if (railRef.current !== null && railRef.current.contains(document.activeElement)) return
      setOpen(false)
    }, CLOSE_DELAY)
  }
  const cancelClose = () => {
    if (timer.current !== null) {
      window.clearTimeout(timer.current)
      timer.current = null
    }
  }
  useEffect(() => {
    return () => {
      if (timer.current !== null) window.clearTimeout(timer.current)
    }
  }, [])

  return (
    <nav
      ref={railRef}
      role="navigation"
      aria-label={t('rail.aria')}
      className={[styles.rail, hidden ? styles.hidden : ''].filter(Boolean).join(' ')}
      onPointerEnter={() => {
        // 悬停竖轨：取消待关闭定时器并展开面板
        cancelClose()
        setOpen(true)
      }}
      onPointerLeave={scheduleClose}
      // 键盘可达性：面板展开不依赖 hover——Tab 聚焦到任意 tick（onFocus 为
      // focusin 冒泡）即展开；焦点移出 rail（onBlur 为 focusout 冒泡，且
      // tick 间移动时 relatedTarget 仍在 rail 内）才延迟关闭。
      onFocus={() => {
        cancelClose()
        setOpen(true)
      }}
      onBlur={(ev) => {
        const next = ev.relatedTarget
        if (next instanceof Node && railRef.current !== null && railRef.current.contains(next)) {
          return
        }
        scheduleClose()
      }}
    >
      <div
        className={[styles.bg, open ? styles.bgHidden : ''].filter(Boolean).join(' ')}
        aria-hidden="true"
      />
      <div
        className={[
          styles.wrap,
          entries.length > WRAP_MAX_THRESHOLD ? styles.wrapMax : '',
          open ? styles.wrapShow : '',
          side === 'left' ? styles.wrapLeft : '',
        ]
          .filter(Boolean)
          .join(' ')}
        onPointerEnter={cancelClose}
        onPointerLeave={scheduleClose}
      >
        <div
          className={[styles.page, side === 'left' ? styles.pageLeft : '']
            .filter(Boolean)
            .join(' ')}
        >
          {entries.map((entry, i) => (
            <TimelineTick
              key={entry.seq}
              entry={entry}
              ordinal={i + 1}
              isCurrent={entry.seq === currentSeq}
              side={side}
              t={t}
              onJump={onJump}
            />
          ))}
        </div>
      </div>
    </nav>
  )
})
