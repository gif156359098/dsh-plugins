// src/client/HistoryBadge.tsx
import { useEffect, useState } from 'react'
import type { NavStore } from './navStore.js'

interface HistoryBadgeProps {
  /** inject 面（Task 5 注入 NavStore 实例）。 */
  nav: NavStore
  /** locale 翻译（宽松签名，与 dsh-at-file 卡片一致）。 */
  t: (key: string) => string
}

/** 工具行徽标：导航激活时显示「历史 n/m」，否则 null（零布局占用）。 */
export function HistoryBadge({ nav, t }: HistoryBadgeProps) {
  const [state, setState] = useState(nav.get())
  useEffect(() => nav.subscribe(() => setState(nav.get())), [nav])

  if (state.cursor === null) return null
  const total = state.entries.length
  const back = Math.max(1, total - state.cursor) // 从最近往回数：cursor=len-1 → 1；sentinel(cursor===len) 时夹到 1
  return (
    <span
      data-plugin="dsh-input-history"
      style={{
        fontSize: 12,
        lineHeight: 1,
        color: 'var(--dsw-alias-label-caption)',
        whiteSpace: 'nowrap',
        userSelect: 'none',
      }}
    >
      {t('badge.history')} {back}/{total}
    </span>
  )
}
