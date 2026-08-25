import { useEffect, useRef, type ReactNode } from 'react'
import styles from './mcp-modal.module.css'

export interface McpEntryModalProps {
  /** 弹窗标题（新增/编辑文案由调用方决定） */
  title: string
  /** 关闭按钮的无障碍标签 */
  closeLabel: string
  /** 表单忙碌时禁止关闭（保存/测试进行中） */
  busy: boolean
  onClose(): void
  children: ReactNode
}

/**
 * 新增/编辑服务器的弹窗壳：遮罩 + 居中容器 + 标题 + 关闭按钮。
 * 表单本体（EntryEditor）由调用方作为 children 传入；Esc 与遮罩点击关闭，
 * 忙碌时两者均被禁用，避免保存/测试进行中被丢弃。
 */
export function McpEntryModal({
  title,
  closeLabel,
  busy,
  onClose,
  children,
}: McpEntryModalProps): JSX.Element {
  const dialogRef = useRef<HTMLDivElement>(null)

  // 打开时聚焦弹窗容器（键盘用户直接进入表单），关闭时还原
  useEffect(() => {
    dialogRef.current?.focus()
  }, [])

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent): void => {
      if (e.key === 'Escape' && !busy) onClose()
    }
    document.addEventListener('keydown', onKeyDown)
    return () => document.removeEventListener('keydown', onKeyDown)
  }, [busy, onClose])

  return (
    <div
      className={styles.dialogOverlay}
      role="presentation"
      onClick={() => {
        if (!busy) onClose()
      }}
    >
      <div
        ref={dialogRef}
        className={styles.dialog}
        role="dialog"
        aria-modal="true"
        aria-label={title}
        tabIndex={-1}
        onClick={(e) => e.stopPropagation()}
      >
        <div className={styles.dialogHead}>
          <h2 className={styles.dialogTitle}>{title}</h2>
          <button
            type="button"
            className={styles.dialogClose}
            aria-label={closeLabel}
            disabled={busy}
            onClick={onClose}
          >
            ×
          </button>
        </div>
        {children}
      </div>
    </div>
  )
}
