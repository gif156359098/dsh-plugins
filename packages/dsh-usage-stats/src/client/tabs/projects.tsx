import { useState } from 'react'
import { fmtTokens, formatYuan, type TokenUnit } from '../charts'
import type { UsageSummary } from '../usage-api'
import { shortPath } from './overview'
import styles from './projects.module.css'

export interface ProjectsProps {
  data: UsageSummary
  unit: TokenUnit
  t: (key: string) => string
}

/**
 * 项目 tab：按 cwd 的卡片墙。项目名只取路径末段（完整路径给 title），
 * 点开显示该项目下的会话数与前几个会话。
 */
export function Projects({ data, unit, t }: ProjectsProps): JSX.Element {
  const [open, setOpen] = useState<string | null>(null)
  if (data.byProject.length === 0) {
    return (
      <div className={styles.wrap}>
        <p role="status" className={styles.empty} data-projects-empty="">
          {t('usage-stats.projects.empty')}
        </p>
      </div>
    )
  }
  const max = data.byProject.reduce((a, p) => Math.max(a, p.tokens), 0)
  const nameOf = (cwd: string): string =>
    cwd === '(no cwd)' || cwd === '' ? t('usage-stats.dim.noCwd') : shortPath(cwd)

  return (
    <div className={styles.wrap} data-usage-projects="">
      {data.byProject.map((p) => {
        const sessions = data.sessions.filter((s) => (s.meta.cwd ?? '') === p.cwd)
        const isOpen = open === p.cwd
        return (
          <section key={p.cwd} className={styles.card} data-project-card={p.cwd}>
            <button
              type="button"
              className={styles.head}
              aria-expanded={isOpen}
              data-project-toggle={p.cwd}
              onClick={() => setOpen(isOpen ? null : p.cwd)}
            >
              <span className={styles.name} title={p.cwd}>
                {nameOf(p.cwd)}
              </span>
              <span className={styles.metrics}>
                <b>{fmtTokens(p.tokens, unit)}</b>
                <em>{formatYuan(p.cost)}</em>
              </span>
            </button>
            {/* 占比条：宽度相对最大项目（不是总和），这样"第一名占满"更有比较意义 */}
            <div className={styles.track}>
              <div
                className={styles.fill}
                style={{ width: (max > 0 ? (p.tokens / max) * 100 : 0) + '%' }}
              />
            </div>
            <div className={styles.sub}>
              {t('usage-stats.projects.sessions') + ' ' + String(sessions.length)}
            </div>
            {isOpen && (
              <ul className={styles.list} data-project-sessions={p.cwd}>
                {sessions.slice(0, 8).map((s) => (
                  <li key={s.id}>
                    <span className={styles.sid}>{s.id.slice(0, 8)}</span>
                    <span>{fmtTokens(s.tokens, unit)}</span>
                    <span>{formatYuan(s.cost)}</span>
                  </li>
                ))}
              </ul>
            )}
          </section>
        )
      })}
    </div>
  )
}
