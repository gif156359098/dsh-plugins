import styles from './toast.module.css'

/** 右下角轻量提示（2.5s 自动消失）；kind=error 红字。 */
export function showToast(root: Document, message: string, kind: 'error' | 'info' = 'info'): void {
  const host = root.createElement('div')
  host.setAttribute('data-dst-toast', 'true')
  host.className = styles.toast + (kind === 'error' ? ' ' + styles.error : '')
  host.textContent = message
  root.body.appendChild(host)
  setTimeout(() => host.remove(), 2500)
}
