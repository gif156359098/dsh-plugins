import { useEffect, useRef, useState } from 'react'
import type { TimelineEntry } from './timeline-model.js'
import styles from './rail.module.css'

export interface TimelineRailProps {
  entries: readonly TimelineEntry[]
  /** 指示线相对滚动容器可视区顶部的偏移（px），组件内部 clamp 到竖轨高度内。 */
  tops: readonly { seq: number; top: number }[]
  currentSeq: number | null
  /** 滚动容器可视区高度（px，scrollport 实测），用于 clamp 指示线位置。 */
  viewportHeight: number
  side: 'left' | 'right'
  hidden: boolean
  t: (key: string, params?: Record<string, unknown>) => string
  onJump: (seq: number) => void
}

/** 悬停延迟（ms）：离开竖轨/面板后延迟关闭，避免闪烁。 */
const CLOSE_DELAY = 150
/** 预览面板最多显示的条目数。 */
const PREVIEW_LIMIT = 20

function formatTime(time: number): string {
  try {
    return new Date(time).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })
  } catch {
    return String(time)
  }
}

/**
 * 时间线竖轨：每条用户消息一个指示线（点击跳转），悬停展开预览面板
 * （当前阅读位置高亮）。挂载于官方会话主体容器内部（wiring 负责），
 * 层级低于全局面板（z-index 1/10 < overlayLayer 20）。
 */
export function TimelineRail({
  entries,
  tops,
  currentSeq,
  viewportHeight,
  side,
  hidden,
  t,
  onJump,
}: TimelineRailProps) {
  const [open, setOpen] = useState(false)
  const timer = useRef<number | null>(null)

  const scheduleClose = () => {
    if (timer.current !== null) window.clearTimeout(timer.current)
    timer.current = window.setTimeout(() => setOpen(false), CLOSE_DELAY)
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

  /** 指示线纵坐标 clamp：不可见视口（<=0）退回 0，负值归 0，超底边收进 8px。 */
  const clampTop = (top: number): number => {
    if (viewportHeight <= 0) return 0
    return Math.max(0, Math.min(top, viewportHeight - 8))
  }

  // 指示线只渲染有 DOM 锚点的条目（tops 由 controller 从行派生），
  // 避免快照有而 DOM 未渲染的 seq 在顶部堆出幻影指示线。
  const tickOrdinal = new Map(entries.map((e, i) => [e.seq, i]))

  const preview = entries.slice(-PREVIEW_LIMIT)

  return (
    <nav
      role="navigation"
      aria-label={t('rail.aria')}
      className={[
        styles.rail,
        side === 'left' ? styles.railLeft : styles.railRight,
        hidden ? styles.hidden : '',
      ]
        .filter(Boolean)
        .join(' ')}
      onPointerEnter={() => {
        // 悬停竖轨：取消待关闭定时器并展开预览面板
        cancelClose()
        setOpen(true)
      }}
      onPointerLeave={scheduleClose}
    >
      {tops.map((tick) => (
        <button
          key={tick.seq}
          type="button"
          data-tick=""
          aria-label={t('rail.jumpAria', { n: (tickOrdinal.get(tick.seq) ?? -1) + 1 })}
          className={tick.seq === currentSeq ? styles.tick + ' ' + styles.current : styles.tick}
          style={{ top: clampTop(tick.top) + 'px' }}
          onClick={() => onJump(tick.seq)}
          onKeyDown={(ev) => {
            if (ev.key === 'Enter') {
              // 阻止原生按钮的合成 click，避免 Enter 双触发 onJump
              ev.preventDefault()
              onJump(tick.seq)
            }
          }}
        />
      ))}
      {open && (
        <div
          className={[styles.panel, side === 'left' ? styles.panelLeft : styles.panelRight]
            .filter(Boolean)
            .join(' ')}
          onPointerEnter={cancelClose}
          onPointerLeave={scheduleClose}
        >
          <p className={styles.panelTitle}>{t('rail.previewTitle')}</p>
          <div className={styles.list}>
            {preview.length === 0 ? (
              <p className={styles.empty}>{t('rail.previewTitle')}</p>
            ) : (
              preview.map((e) => (
                <button
                  key={e.seq}
                  type="button"
                  data-preview=""
                  className={
                    e.seq === currentSeq ? styles.item + ' ' + styles.itemCurrent : styles.item
                  }
                  onClick={() => onJump(e.seq)}
                >
                  <span className={styles.itemTime}>{formatTime(e.time)}</span>
                  <span className={styles.itemPreview}>
                    {e.preview.length > 0 ? e.preview : `#${e.seq}`}
                  </span>
                </button>
              ))
            )}
          </div>
        </div>
      )}
    </nav>
  )
}
