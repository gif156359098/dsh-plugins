import { useEffect, useRef, useState } from 'react'
import { formatCompactYuan, fmtTokens, type TokenUnit } from './charts'
import type { SidebarMetric } from './card-model'
import type { OpenStore } from './open-store'
import type { Range, UsageApiResult } from './usage-api'
import styles from './trigger.module.css'

// 16 viewBox 线型柱状图（1.5 描边，与仪表盘统计卡图标同风格）：基线 + 三根高低柱
const ICON_BAR_CHART = 'M2.5 13.5h11 M5 13.5v-2.5 M8 13.5v-7 M11 13.5v-4.5'

export interface UsageTriggerProps {
  t: (key: string, params?: Record<string, unknown>) => string
  store: OpenStore
  wide?: boolean
  /** 今日/区间汇总（host 侧已按峰谷计价）；trigger 只取 range "today"。 */
  summary: (range: Range) => Promise<UsageApiResult>
  /** 侧栏读数三态（每次调用时求值，保证配置变更后 ≤1 刷新周期生效）。 */
  sidebarMetric: () => SidebarMetric
  /** token 紧凑格式的单位口径（跟随 ui.unit；仅在 sidebarMetric === 'tokens' 时用到）。 */
  tokenUnit: () => TokenUnit
  /** 自动刷新秒数（每次调用时求值）；≤0 表示仅挂载时拉取一次。 */
  refreshSeconds: () => number
}

// 类名沿用 sidebarCost*：它们已在 trigger.module.css 与样式守卫里定名，
// 改名的收益只是措辞，代价是同时动 CSS + 测试 + 守卫三处（AGENTS.md 的类名残留规则）。
type MetricState =
  | { kind: 'loading' }
  | { kind: 'hidden' }
  | { kind: 'error' }
  | { kind: 'ok'; metric: 'cost' | 'tokens'; value: number; unit: TokenUnit }

export function UsageTrigger(props: UsageTriggerProps): JSX.Element {
  const { t, store, wide, summary, sidebarMetric, tokenUnit, refreshSeconds } = props
  const label = t('usage-stats.open')
  const [metric, setMetric] = useState<MetricState>({ kind: 'loading' })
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
      const which = sidebarMetric()
      if (which === 'off') {
        setMetric({ kind: 'hidden' })
        arm()
        return
      }
      const r = await summary('today')
      if (id !== seq.current) return
      if (!r.ok) {
        setMetric({ kind: 'error' })
      } else if (!r.value.meta.enabled) {
        setMetric({ kind: 'hidden' })
      } else {
        setMetric({
          kind: 'ok',
          metric: which,
          value: which === 'cost' ? r.value.totals.cost : r.value.totals.tokens,
          unit: tokenUnit(),
        })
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
      viewBox="0 0 16 16"
      fill="none"
      aria-hidden="true"
    >
      <path
        d={ICON_BAR_CHART}
        stroke="currentColor"
        strokeWidth={1.5}
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  )
  const open = (): void => store.toggle()

  if (wide === false) {
    // 收起窄轨：单个可点按钮（无 row、无读数）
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
    metric.kind === 'ok' ? (
      <div
        className={styles.sidebarCost}
        title={
          metric.metric === 'cost'
            ? t('usage-stats.sidebar.costTooltip', { value: metric.value.toFixed(2) })
            : t('usage-stats.sidebar.tokensTooltip', { value: String(metric.value) })
        }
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
        <span className={styles.sidebarCostText}>
          {metric.metric === 'cost'
            ? formatCompactYuan(metric.value)
            : fmtTokens(metric.value, metric.unit)}
        </span>
      </div>
    ) : metric.kind === 'hidden' ? null : (
      <span
        className={styles.sidebarCostMuted}
        title={metric.kind === 'error' ? t('usage-stats.sidebar.costUnavailable') : undefined}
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
