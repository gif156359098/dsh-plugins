import { useEffect, useRef, type ReactNode } from 'react'
import { Modal } from '@deepseek-ai/dsh-client-ui-primitives'
import styles from './mcp-dialog.module.css'

export interface McpDialogProps {
  /** 对话框标题（官方 Modal 的 title 槽：既渲染标题，也是 aria-label） */
  title: string
  /** 标题下的说明行（官方 Modal 的 description 槽），交代这次写入落到哪里 */
  description?: string
  /** 关闭按钮的无障碍标签 */
  closeLabel: string
  /** 卡片宽度档：表单需要宽卡，结果页窄卡 */
  size: 'form' | 'result'
  /** 忙碌时禁止关闭（保存/测试进行中） */
  busy?: boolean
  /** 常驻动作条（官方 Modal 的 footer 槽）：内容再长也不随滚动跑掉 */
  footer?: ReactNode
  onClose(): void
  children: ReactNode
}

/**
 * 新增/编辑/测试结果共用的弹窗外壳。
 *
 * 外观与语义全部交给官方 primitives 的 Modal（portal 到 body、遮罩点击与 Esc 关闭、
 * role=dialog + aria-modal + aria-label、自带标题行与关闭按钮），本组件只做官方 Modal
 * 没做的三件事：
 *
 * 1. **尺寸与滚动**：按官方契约传 `className`（限宽 + `max-height: 100%`）与
 *    `contentClassName`（`min-height: 0` + `overflow-y: auto`）。缺了这两个，Modal 就只有
 *    380px 的确认框尺寸、且没有任何滚动容器——表单比视口高时上下两端都够不着。动作条走
 *    官方 `footer` 槽，因此始终固定在卡片底部。
 * 2. **焦点管理**：打开时聚焦对话框、卸载时还原到打开前的元素；Tab 在对话框内循环
 *    （含官方自绘的关闭按钮），不逃逸到背景页面。
 * 3. **忙碌时禁止关闭**：busy 时把 onClose 换成 no-op —— 官方 Modal 的 Esc 与遮罩点击
 *    都走同一个 onClose，一处即可同时禁用两者。
 */
export function McpDialog({
  title,
  description,
  closeLabel,
  size,
  busy = false,
  footer,
  onClose,
  children,
}: McpDialogProps): JSX.Element {
  const boxRef = useRef<HTMLDivElement>(null)
  // 打开前的活动元素：关闭（卸载）时还原焦点，键盘用户不丢失位置
  const restoreRef = useRef<HTMLElement | null>(null)

  useEffect(() => {
    restoreRef.current =
      document.activeElement instanceof HTMLElement ? document.activeElement : null
    const dialog = boxRef.current?.closest<HTMLElement>('[role="dialog"]') ?? null
    dialog?.setAttribute('tabindex', '-1')
    dialog?.focus()
    return () => {
      restoreRef.current?.focus()
      restoreRef.current = null
    }
  }, [])

  // Tab 焦点陷阱（在对话框内循环，不逃逸到背景页面）
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent): void => {
      if (e.key !== 'Tab') return
      const dialog = boxRef.current?.closest<HTMLElement>('[role="dialog"]') ?? null
      if (dialog === null) return
      const focusables = dialog.querySelectorAll<HTMLElement>(
        'a[href], button:not(:disabled), input:not(:disabled), select:not(:disabled), textarea:not(:disabled), [tabindex]:not([tabindex="-1"])',
      )
      if (focusables.length === 0) return
      const first = focusables[0]
      const last = focusables[focusables.length - 1]
      if (e.shiftKey && document.activeElement === first) {
        e.preventDefault()
        last.focus()
      } else if (!e.shiftKey && document.activeElement === last) {
        e.preventDefault()
        first.focus()
      }
    }
    document.addEventListener('keydown', onKeyDown)
    return () => document.removeEventListener('keydown', onKeyDown)
  }, [])

  return (
    <Modal
      open
      title={title}
      description={description}
      closeLabel={closeLabel}
      className={styles.card + ' ' + (size === 'form' ? styles.form : styles.result)}
      contentClassName={styles.content}
      footer={footer}
      onClose={busy ? () => {} : onClose}
    >
      <div ref={boxRef}>{children}</div>
    </Modal>
  )
}
