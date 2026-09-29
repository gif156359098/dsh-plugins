import { Fragment, useMemo, useState } from 'react'
import { fmtTokens, formatYuan, type TokenUnit } from '../charts'
import type { UsageSummary } from '../usage-api'
import { fetchSessionDetail, hourlyBucketsFrom, type SessionDetail } from '../session-detail-api'
import { TrendChart } from '../viz/trend'
import { nextDir, pageCount, pageOf, sortRows, type SortDir } from './sort'
import { shortPath } from './overview'
import styles from './sessions.module.css'

type Row = UsageSummary['sessions'][number]
type SortKey = 'createdAt' | 'requests' | 'tokens' | 'cost'

const COLUMNS: Array<{ key: SortKey | null; label: string; numeric: boolean }> = [
  { key: 'createdAt', label: 'time', numeric: false },
  { key: null, label: 'project', numeric: false },
  { key: null, label: 'kind', numeric: false },
  { key: 'requests', label: 'requests', numeric: true },
  { key: 'tokens', label: 'tokens', numeric: true },
  { key: 'cost', label: 'cost', numeric: true },
]

const valueOf = (r: Row, k: SortKey): number =>
  k === 'createdAt'
    ? r.meta.createdAt
    : k === 'requests'
      ? r.requests
      : k === 'tokens'
        ? r.tokens
        : r.cost

export interface SessionsProps {
  data: UsageSummary
  unit: TokenUnit
  t: (key: string) => string
  /** 详情拉取（可注入以便测试）。默认打真实路由。 */
  detail?: (id: string) => Promise<SessionDetail | null>
  pageSize?: number
}

export function Sessions({
  data,
  unit,
  t,
  detail = fetchSessionDetail,
  pageSize = 20,
}: SessionsProps): JSX.Element {
  const [key, setKey] = useState<SortKey>('createdAt')
  const [dir, setDir] = useState<SortDir>('desc')
  const [page, setPage] = useState(0)
  const [openId, setOpenId] = useState<string | null>(null)
  const [detailRows, setDetailRows] = useState<SessionDetail | null>(null)
  const [loading, setLoading] = useState(false)

  const rows = useMemo(
    () => sortRows(data.sessions, (r) => valueOf(r, key), dir),
    [data.sessions, key, dir],
  )
  const pages = pageCount(rows.length, pageSize)
  const visible = pageOf(rows, page, pageSize)
  const idsOnPage = useMemo(() => new Set(rows.map((r) => r.id)), [rows])

  const onSort = (k: SortKey): void => {
    const same = k === key
    setDir(nextDir(dir, same))
    setKey(k)
    setPage(0)
  }

  const toggle = (id: string): void => {
    if (openId === id) {
      setOpenId(null)
      setDetailRows(null)
      return
    }
    setOpenId(id)
    setDetailRows(null)
    setLoading(true)
    void detail(id)
      .then((d) => setDetailRows(d))
      .finally(() => setLoading(false))
  }

  if (rows.length === 0) {
    return (
      <div className={styles.wrap}>
        <p role="status" className={styles.empty} data-sessions-empty="">
          {t('usage-stats.sessions.empty')}
        </p>
      </div>
    )
  }

  const fmt = (v: number): string => fmtTokens(v, unit)

  return (
    <div className={styles.wrap} data-usage-sessions="">
      <table className={styles.table}>
        <thead>
          <tr>
            {COLUMNS.map((c) => (
              <th
                key={c.label}
                aria-sort={
                  c.key === null
                    ? undefined
                    : c.key === key
                      ? dir === 'asc'
                        ? 'ascending'
                        : 'descending'
                      : 'none'
                }
                className={c.numeric ? styles.num : undefined}
              >
                {c.key === null ? (
                  t('usage-stats.sessions.' + c.label)
                ) : (
                  <button
                    type="button"
                    className={styles.th}
                    data-session-sort={c.key}
                    onClick={() => onSort(c.key as SortKey)}
                  >
                    {t('usage-stats.sessions.' + c.label)}
                    {c.key === key ? (dir === 'asc' ? ' ↑' : ' ↓') : ''}
                  </button>
                )}
              </th>
            ))}
            <th />
          </tr>
        </thead>
        <tbody>
          {visible.map((r) => {
            const parent = r.meta.parentSession
            const parentReachable = parent !== undefined && idsOnPage.has(parent)
            return (
              <Fragment key={r.id}>
                <tr data-session-row={r.id}>
                  <td>{new Date(r.meta.createdAt).toLocaleString()}</td>
                  <td title={r.meta.cwd ?? ''}>
                    {r.meta.cwd === undefined || r.meta.cwd === ''
                      ? t('usage-stats.dim.noCwd')
                      : shortPath(r.meta.cwd)}
                  </td>
                  <td>{t(r.meta.isSubagent ? 'usage-stats.dim.sub' : 'usage-stats.dim.main')}</td>
                  <td className={styles.num}>{String(r.requests)}</td>
                  <td className={styles.num}>{fmt(r.tokens)}</td>
                  <td className={styles.num}>{formatYuan(r.cost)}</td>
                  <td>
                    <button
                      type="button"
                      className={styles.expand}
                      aria-expanded={openId === r.id}
                      data-session-expand={r.id}
                      onClick={() => toggle(r.id)}
                    >
                      {t(
                        openId === r.id
                          ? 'usage-stats.sessions.collapse'
                          : 'usage-stats.sessions.expand',
                      )}
                    </button>
                  </td>
                </tr>
                {openId === r.id && (
                  <tr data-session-detail={r.id}>
                    <td colSpan={7} className={styles.detailCell}>
                      {loading && <p role="status">{t('usage-stats.sessions.loading')}</p>}
                      {!loading && detailRows === null && (
                        <p role="status">{t('usage-stats.sessions.detailFailed')}</p>
                      )}
                      {!loading && detailRows !== null && (
                        <div className={styles.detail}>
                          <div className={styles.detailMeta}>
                            <span>
                              {t('usage-stats.sessions.rowCount') +
                                ' ' +
                                String(detailRows.rows.length) +
                                ' / ' +
                                String(detailRows.total)}
                            </span>
                            {detailRows.rows.length >= detailRows.total && (
                              <span className={styles.muted}>
                                {t('usage-stats.sessions.complete')}
                              </span>
                            )}
                            {/* 归属链：父会话不在本次数据里就不做成链接（点了没反应比没有更糟） */}
                            {parent !== undefined &&
                              (parentReachable ? (
                                <button
                                  type="button"
                                  className={styles.parentLink}
                                  data-session-parent={parent}
                                  onClick={() => toggle(parent)}
                                >
                                  {t('usage-stats.sessions.parent') + ' ' + parent.slice(0, 8)}
                                </button>
                              ) : (
                                <span className={styles.muted} title={parent}>
                                  {t('usage-stats.sessions.parentMissing')}
                                </span>
                              ))}
                          </div>
                          <TrendChart
                            buckets={hourlyBucketsFrom(detailRows.rows)}
                            metric="tokens"
                            unit={unit}
                            t={t}
                          />
                        </div>
                      )}
                    </td>
                  </tr>
                )}
              </Fragment>
            )
          })}
        </tbody>
      </table>

      {pages > 1 && (
        <div className={styles.pager}>
          <button
            type="button"
            className={styles.pageBtn}
            disabled={page === 0}
            data-session-page="prev"
            onClick={() => setPage((p) => Math.max(0, p - 1))}
          >
            {t('usage-stats.sessions.prev')}
          </button>
          <span className={styles.pageInfo} data-session-page-info="">
            {String(page + 1) + ' / ' + String(pages)}
          </span>
          <button
            type="button"
            className={styles.pageBtn}
            disabled={page >= pages - 1}
            data-session-page="next"
            onClick={() => setPage((p) => Math.min(pages - 1, p + 1))}
          >
            {t('usage-stats.sessions.next')}
          </button>
        </div>
      )}
    </div>
  )
}
