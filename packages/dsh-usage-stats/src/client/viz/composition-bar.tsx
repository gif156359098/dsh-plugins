import styles from './composition-bar.module.css'

export interface CompositionItem {
  key: string
  label: string
  value: number
  /** CSS 变量名（色值集中在 theme.css）。 */
  colorVar: string
}

export interface CompositionBarProps {
  items: readonly CompositionItem[]
  /** 数值格式化（token 或金额，由调用方决定口径）。 */
  format: (v: number) => string
}

/**
 * 单条占比构成条（TokenTracker 的 provider distribution bar 同款）：
 * 一条 6px 圆角 flex，每段宽度按占比；下方是图例。
 * `data-composition-seg` 是稳定 DOM 契约。
 */
export function CompositionBar({ items, format }: CompositionBarProps): JSX.Element | null {
  const shown = items.filter((i) => i.value > 0)
  const total = shown.reduce((a, i) => a + i.value, 0)
  if (shown.length === 0 || total <= 0) return null
  return (
    <div>
      <div className={styles.bar}>
        {shown.map((i) => (
          <div
            key={i.key}
            data-composition-seg={i.key}
            className={styles.seg}
            style={{ width: (i.value / total) * 100 + '%', background: 'var(' + i.colorVar + ')' }}
            title={i.label + ' ' + format(i.value)}
          />
        ))}
      </div>
      <div className={styles.legend}>
        {shown.map((i) => (
          <span key={i.key} className={styles.legendItem}>
            <i className={styles.dot} style={{ background: 'var(' + i.colorVar + ')' }} />
            {i.label}
            <b>{((i.value / total) * 100).toFixed(1) + '%'}</b>
          </span>
        ))}
      </div>
    </div>
  )
}
