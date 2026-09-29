import { useMemo, useState } from 'react'
import { fmtTokens, formatYuan, type TokenUnit } from '../format'
import type { UsageSummary } from '../usage-api'
import { nextDir, sortRows, type SortDir } from './sort'
import styles from './detail.module.css'

type Row = UsageSummary['daily'][number]
type SortKey = 'day' | 'tokens' | 'input' | 'cacheRead' | 'output' | 'reasoning' | 'cost'

const COLUMNS: Array<{ key: SortKey; label: string }> = [
  { key: 'day', label: 'day' },
  { key: 'tokens', label: 'total' },
  { key: 'input', label: 'input' },
  { key: 'cacheRead', label: 'cache' },
  { key: 'output', label: 'output' },
  { key: 'reasoning', label: 'reasoning' },
  { key: 'cost', label: 'cost' },
]

const valueOf = (r: Row, k: SortKey): number => (k === 'day' ? 0 : r[k])

export interface DetailProps {
  data: UsageSummary
  unit: TokenUnit
  t: (key: string) => string
}

/** 明细 tab：日 × 分量表。合计行必须等于**全部行**之和（不是可见页）。 */
export function Detail({ data, unit, t }: DetailProps): JSX.Element {
  const [key, setKey] = useState<SortKey>('day')
  const [dir, setDir] = useState<SortDir>('desc')
  const rows = useMemo(
    () =>
      key === 'day'
        ? [...data.daily].reverse()
        : sortRows(
            data.daily.map((d) => ({ ...d, id: d.day })),
            (r) => valueOf(r, key),
            dir,
          ),
    [data.daily, key, dir],
  )
  if (rows.length === 0) {
    return (
      <div className={styles.wrap}>
        <p role="status" className={styles.empty} data-detail-empty="">
          {t('usage-stats.detail.empty')}
        </p>
      </div>
    )
  }
  const sum = rows.reduce(
    (a, r) => ({
      tokens: a.tokens + r.tokens,
      input: a.input + r.input,
      cacheRead: a.cacheRead + r.cacheRead,
      output: a.output + r.output,
      reasoning: a.reasoning + r.reasoning,
      cost: a.cost + r.cost,
    }),
    { tokens: 0, input: 0, cacheRead: 0, output: 0, reasoning: 0, cost: 0 },
  )
  const fmt = (v: number): string => fmtTokens(v, unit)

  const onSort = (k: SortKey): void => {
    const same = k === key
    setDir(nextDir(dir, same))
    setKey(k)
  }

  return (
    <div className={styles.wrap} data-usage-detail="">
      <table className={styles.table}>
        <thead>
          <tr>
            {COLUMNS.map((c) => (
              <th
                key={c.key}
                aria-sort={c.key === key ? (dir === 'asc' ? 'ascending' : 'descending') : 'none'}
                className={c.key === 'day' ? undefined : styles.num}
              >
                <button
                  type="button"
                  className={styles.th}
                  data-detail-sort={c.key}
                  onClick={() => onSort(c.key)}
                >
                  {t('usage-stats.detail.' + c.label)}
                  {c.key === key ? (dir === 'asc' ? ' ↑' : ' ↓') : ''}
                </button>
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {rows.map((r) => (
            <tr key={r.day} data-detail-row={r.day}>
              <td>{r.day}</td>
              <td className={styles.num}>{fmt(r.tokens)}</td>
              <td className={styles.num}>{fmt(r.input)}</td>
              <td className={styles.num}>{fmt(r.cacheRead)}</td>
              <td className={styles.num}>{fmt(r.output)}</td>
              <td className={styles.num}>{fmt(r.reasoning)}</td>
              <td className={styles.num}>{formatYuan(r.cost)}</td>
            </tr>
          ))}
        </tbody>
        <tfoot>
          <tr data-detail-total="">
            <td>{t('usage-stats.detail.totalRow')}</td>
            <td className={styles.num}>{fmt(sum.tokens)}</td>
            <td className={styles.num}>{fmt(sum.input)}</td>
            <td className={styles.num}>{fmt(sum.cacheRead)}</td>
            <td className={styles.num}>{fmt(sum.output)}</td>
            <td className={styles.num}>{fmt(sum.reasoning)}</td>
            <td className={styles.num}>{formatYuan(sum.cost)}</td>
          </tr>
        </tfoot>
      </table>
    </div>
  )
}
