import { useCallback, useEffect, useState } from 'react'
import type { MemsearchApi } from './api.js'
import type { Candidate } from './types.js'
import { ChevronIcon } from './icons.js'
import styles from './dock.module.css'

export interface DockBarProps {
  sessionId: string
  api: MemsearchApi
  t: (key: string, params?: Record<string, string>) => string
}

/**
 * 输入区 dock 条：折叠胶囊（pending 计数）+ 展开条（快捷 Review / 刷新）。
 * 完整管理（配置、文件浏览）引导至 设置 → 记忆中心。无候选时隐藏（零打扰）。
 */
export function DockBar({ sessionId, api, t }: DockBarProps) {
  const [candidates, setCandidates] = useState<Candidate[] | null>(null)
  const [open, setOpen] = useState(false)
  const [busy, setBusy] = useState(false)

  const load = useCallback(() => {
    api
      .listCandidates(sessionId)
      .then(setCandidates)
      .catch(() => setCandidates([]))
  }, [api, sessionId])

  useEffect(() => {
    load()
    const timer = setInterval(load, 30000)
    return () => clearInterval(timer)
  }, [load])

  const pending = (candidates ?? []).filter((c) => c.status === 'candidate')

  // 无候选且未展开：整体隐藏（零打扰）
  if (candidates !== null && pending.length === 0 && !open) return null

  const reviewFirst = (): void => {
    const first = pending[0]
    if (!first || busy) return
    setBusy(true)
    api
      .review(sessionId, first.name)
      .then((r) => {
        if (!r.ok) throw new Error(r.error || 'request failed')
        load()
      })
      .catch(() => {
        /* 失败静默：下轮轮询自会刷新 */
      })
      .finally(() => setBusy(false))
  }

  if (!open) {
    return (
      <button
        type="button"
        className={styles.capsule}
        onClick={() => setOpen(true)}
        title={t('dock.collapsed', { count: String(pending.length) })}
      >
        {t('nav')}
        <span className={styles.dot + (pending.length > 0 ? ' ' + styles.dotHot : '')}>
          {pending.length}
        </span>
        <ChevronIcon
          className={open ? styles.chevron + ' ' + styles.chevronOpen : styles.chevron}
        />
      </button>
    )
  }

  return (
    <div className={styles.bar}>
      <span className={styles.count}>{pending.length}</span>
      <span>{t('dock.expanded', { count: String(pending.length) })}</span>
      <span className={styles.hint}>{t('dock.hint')}</span>
      <button
        type="button"
        className={styles.btn + ' ' + styles.btnPrimary}
        disabled={busy || pending.length === 0}
        onClick={reviewFirst}
      >
        {t('dock.review')}
      </button>
      <button type="button" className={styles.btn} onClick={load}>
        {t('dock.refresh')}
      </button>
      <button
        type="button"
        className={styles.btn}
        onClick={() => setOpen(false)}
        aria-expanded={open}
      >
        <ChevronIcon
          className={open ? styles.chevron + ' ' + styles.chevronOpen : styles.chevron}
        />
      </button>
    </div>
  )
}
