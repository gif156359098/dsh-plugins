import { useCallback, useEffect, useState } from 'react'
import type { MemsearchApi } from './api.js'
import type { Candidate } from './types.js'
import styles from './dock.module.css'

export interface DockBarProps {
  sessionId: string
  api: MemsearchApi
  t: (key: string, params?: Record<string, string>) => string
}

/** 官方 IconChevronDownOutline14 同款 path（内联，保持 bundle 无依赖）。 */
function ChevronIcon({ open }: { open: boolean }) {
  return (
    <svg
      className={open ? styles.chevron + ' ' + styles.chevronOpen : styles.chevron}
      width={14}
      height={14}
      viewBox="0 0 14 14"
      fill="none"
      xmlns="http://www.w3.org/2000/svg"
      aria-hidden="true"
    >
      <path
        d="M11.8486 5.5L11.4238 5.92383L8.69727 8.65137C8.44157 8.90706 8.21562 9.13382 8.01172 9.29785C7.79912 9.46883 7.55595 9.61756 7.25 9.66602C7.08435 9.69222 6.91565 9.69222 6.75 9.66602C6.44405 9.61756 6.20088 9.46883 5.98828 9.29785C5.78438 9.13382 5.55843 8.90706 5.30273 8.65137L2.57617 5.92383L2.15137 5.5L3 4.65137L3.42383 5.07617L6.15137 7.80273C6.42595 8.07732 6.59876 8.24849 6.74023 8.3623C6.87291 8.46904 6.92272 8.47813 6.9375 8.48047C6.97895 8.48703 7.02105 8.48703 7.0625 8.48047C7.07728 8.47813 7.12709 8.46904 7.25977 8.3623C7.40124 8.24849 7.57405 8.07732 7.84863 7.80273L10.5762 5.07617L11 4.65137L11.8486 5.5Z"
        fill="currentColor"
      />
    </svg>
  )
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
        <ChevronIcon open={false} />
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
        <ChevronIcon open={open} />
      </button>
    </div>
  )
}
