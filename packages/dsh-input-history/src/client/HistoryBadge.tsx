// src/client/HistoryBadge.tsx
import { useEffect, useState } from 'react'
import { Tooltip } from '@deepseek-ai/dsh-client-ui-primitives/client'
import type { NavStore } from './navStore.js'
import css from './badge.module.css'

interface HistoryBadgeProps {
  /** inject 面（Task 5 注入 NavStore 实例）。 */
  nav: NavStore
  /** locale 翻译（宽松签名，与 dsh-at-file 卡片一致）。 */
  t: (key: string) => string
}

/**
 * 工具行徽标：导航激活时显示「历史 n/m」，未激活时完全不渲染（不占位）。
 * role="status" 供屏幕阅读器播报导航位置。back === 0 表示"越过最新"的过渡位
 * （sentinel）：草稿仍显示最新条目，再按 ↓ 将恢复原始草稿（title 提示）。
 *
 * 无历史条目时同样不渲染 —— 否则新会话工具行会常驻一段空白。
 */
export function HistoryBadge({ nav, t }: HistoryBadgeProps) {
  const [state, setState] = useState(nav.get())
  useEffect(() => nav.subscribe(() => setState(nav.get())), [nav])

  const active = state.cursor !== null
  const total = state.entries.length
  // 没有历史条目 / 未激活：不渲染任何 DOM（不保留占位）。
  if (total === 0 || !active) return null
  // 从最近往回数：cursor=len-1 → 1；sentinel（cursor===len，越过最新）→ 0
  const back = active ? total - (state.cursor as number) : 0
  const label = `${t('badge.history')} ${back}/${total}`
  const restoreHint = back === 0 ? t('badge.hint.restore') : undefined
  return (
    <Tooltip
      label={restoreHint ?? ''}
      disabled={restoreHint === undefined}
      side="top"
      delayMs={300}
      portal
    >
      <span className={css.badge} role="status" aria-atomic="true" data-plugin="dsh-input-history">
        {label}
      </span>
    </Tooltip>
  )
}
