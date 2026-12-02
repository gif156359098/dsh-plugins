import type { CSSProperties } from 'react'
import type { TagDef } from './model.js'
import styles from './badges.module.css'

export interface TagChipProps {
  readonly def: TagDef
  readonly confidence?: number
  readonly source?: 'auto' | 'manual'
  readonly className?: string
}

export function TagChip({ def, confidence, className }: TagChipProps) {
  const title = `${def.label}${confidence === undefined ? '' : ` · ${Math.round(confidence * 100)}%`}`
  return (
    <span
      className={`${styles.chip} ${className ?? ''}`}
      style={{ '--tag-color': def.color } as CSSProperties}
      title={title}
    >
      <span className={styles.dot} />
      {def.short}
    </span>
  )
}
