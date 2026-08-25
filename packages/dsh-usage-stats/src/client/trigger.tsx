import { useEffect, useRef, useState } from 'react'
import { formatCompactYuan } from './charts'
import type { OpenStore } from './open-store'
import type { Range, UsageApiResult } from './usage-api'
import styles from './trigger.module.css'

// 用户指定的柱状图图标（Ant Design bar-chart 风格，1024 viewBox，自带内边距）
const ICON_BAR_CHART =
  'M888 792H200V168c0-4.4-3.6-8-8-8h-56c-4.4 0-8 3.6-8 8v688c0 4.4 3.6 8 8 8h752c4.4 0 8-3.6 8-8v-56c0-4.4-3.6-8-8-8zm-600-80h56c4.4 0 8-3.6 8-8V560c0-4.4-3.6-8-8-8h-56c-4.4 0-8 3.6-8 8v144c0 4.4 3.6 8 8 8zm152 0h56c4.4 0 8-3.6 8-8V384c0-4.4-3.6-8-8-8h-56c-4.4 0-8 3.6-8 8v320c0 4.4 3.6 8 8 8zm152 0h56c4.4 0 8-3.6 8-8V462c0-4.4-3.6-8-8-8h-56c-4.4 0-8 3.6-8 8v242c0 4.4 3.6 8 8 8zm152 0h56c4.4 0 8-3.6 8-8V304c0-4.4-3.6-8-8-8h-56c-4.4 0-8 3.6-8 8v400c0 4.4 3.6 8 8 8z'

export interface UsageTriggerProps {
  t: (key: string, params?: Record<string, unknown>) => string
  store: OpenStore
  wide?: boolean
  /** 今日/区间汇总（host 侧已按峰谷计价）；trigger 只取 range "today"。 */
  summary: (range: Range) => Promise<UsageApiResult>
  /** 侧边栏消费开关（每次调用时求值，保证配置变更后 ≤1 刷新周期生效）。 */
  sidebarCost: () => boolean
  /** 自动刷新秒数（每次调用时求值）；≤0 表示仅挂载时拉取一次。 */
  refreshSeconds: () => number
}

type CostState =
  { kind: 'loading' } | { kind: 'hidden' } | { kind: 'error' } | { kind: 'ok'; cost: number }

export function UsageTrigger(props: UsageTriggerProps): JSX.Element {
  const { t, store, wide, summary, sidebarCost, refreshSeconds } = props
  const label = t('usage-stats.open')
  const [cost, setCost] = useState<CostState>({ kind: 'loading' })
  const seq = useRef(0)

  useEffect(() => {
    let timer: number | undefined
    const arm = (): void => {
      if (timer !== undefined) window.clearInterval(timer)
      timer = undefined
      const secs = refreshSeconds()
      if (secs > 0) timer = window.setInterval(() => void tick(), secs * 1000)
    }
    const tick = async (): Promise<void> => {
      const id = ++seq.current
      if (!sidebarCost()) {
        setCost({ kind: 'hidden' })
        arm()
        return
      }
      const r = await summary('today')
      if (id !== seq.current) return
      if (!r.ok) {
        setCost({ kind: 'error' })
      } else {
        setCost(
          r.value.meta.enabled ? { kind: 'ok', cost: r.value.totals.cost } : { kind: 'hidden' },
        )
      }
      arm()
    }
    void tick()
    return () => {
      seq.current++
      if (timer !== undefined) window.clearInterval(timer)
    }
  }, [])

  const icon = (
    <svg
      className={styles.triggerIcon}
      width={16}
      height={16}
      viewBox="0 0 1024 1024"
      fill="none"
      aria-hidden="true"
    >
      <path fillRule="evenodd" clipRule="evenodd" d={ICON_BAR_CHART} fill="currentColor" />
    </svg>
  )
  const open = (): void => store.toggle()

  if (wide === false) {
    // 收起窄轨：单个可点按钮（无 row、无金额）
    return (
      <button
        type="button"
        className={`${styles.trigger} ${styles.triggerRail}`}
        aria-label={label}
        title={label}
        onClick={open}
      >
        {icon}
      </button>
    )
  }

  const triggerBody = (
    <div className={styles.trigger}>
      {icon}
      <span className={styles.triggerLabel}>{label}</span>
    </div>
  )

  const costEl =
    cost.kind === 'ok' ? (
      <div
        className={styles.sidebarCost}
        title={t('usage-stats.sidebar.costTooltip', { value: cost.cost.toFixed(2) })}
      >
        <svg
          className={styles.sidebarCostIcon}
          width={14}
          height={14}
          viewBox="0 0 16 16"
          aria-hidden="true"
        >
          <path
            d="M2 12L6 8L9 10.5L14 4.5"
            fill="none"
            stroke="currentColor"
            strokeWidth={1.5}
            strokeLinecap="round"
            strokeLinejoin="round"
          />
        </svg>
        <span className={styles.sidebarCostText}>{formatCompactYuan(cost.cost)}</span>
      </div>
    ) : cost.kind === 'hidden' ? null : (
      <span
        className={styles.sidebarCostMuted}
        title={cost.kind === 'error' ? t('usage-stats.sidebar.costUnavailable') : undefined}
      >
        —
      </span>
    )

  return (
    <button
      type="button"
      aria-label={label}
      title={label}
      onClick={open}
      className={styles.triggerRow}
    >
      {triggerBody}
      {costEl}
    </button>
  )
}
