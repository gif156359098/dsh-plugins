import { createRoot, type Root } from 'react-dom/client'
import { useEffect, useRef, useState } from 'react'
import styles from './confirm-dialog.module.css'

export interface ConfirmDialogOptions {
  title: string
  description: string
  confirmLabel: string
  cancelLabel: string
  danger?: boolean
  onConfirm: () => Promise<void>
  onClose: () => void
}

/** 挂一个官方风格确认弹窗（createRoot 到 body 顶层；返回卸载器）。 */
export function mountConfirmDialog(root: Document, opts: ConfirmDialogOptions): () => void {
  const host = root.createElement('div')
  host.setAttribute('data-dst-confirm-dialog', 'true')
  root.body.appendChild(host)
  const rt: Root = createRoot(host)

  let closed = false
  const close = (): void => {
    if (closed) return
    closed = true
    rt.unmount()
    host.remove()
    opts.onClose()
  }

  function Dialog() {
    const [busy, setBusy] = useState(false)
    const [error, setError] = useState<string | null>(null)
    const busyRef = useRef(false)
    busyRef.current = busy

    useEffect(() => {
      const onKey = (e: KeyboardEvent): void => {
        if (e.key === 'Escape' && !busyRef.current) close()
      }
      root.addEventListener('keydown', onKey)
      return () => root.removeEventListener('keydown', onKey)
    }, [])

    const confirm = async (): Promise<void> => {
      if (busyRef.current) return
      setBusy(true)
      setError(null)
      try {
        await opts.onConfirm()
        close()
      } catch (err) {
        setError(err instanceof Error ? err.message : String(err))
        setBusy(false)
      }
    }

    return (
      <div
        className={styles.overlay}
        onPointerDown={(e) => {
          if (e.target === e.currentTarget && !busy) close()
        }}
      >
        <div className={styles.card} role="dialog" aria-modal="true">
          <h2 className={styles.title}>{opts.title}</h2>
          <p className={styles.description}>{opts.description}</p>
          {error !== null && (
            <p className={styles.description + ' ' + styles.error} role="alert">
              {error}
            </p>
          )}
          <div className={styles.footer}>
            <button
              type="button"
              className={styles.button + ' ' + styles.outline}
              disabled={busy}
              onClick={close}
            >
              {opts.cancelLabel}
            </button>
            <button
              type="button"
              className={
                styles.button + ' ' + (opts.danger === true ? styles.danger : styles.primary)
              }
              disabled={busy}
              onClick={() => void confirm()}
            >
              {opts.confirmLabel}
            </button>
          </div>
        </div>
      </div>
    )
  }

  rt.render(<Dialog />)
  return close
}
