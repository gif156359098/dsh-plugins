/** Idempotent card stylesheet injection (same pattern as dsh-turn-status's card-styles). */
export function ensureCardStyles(root: Document = document): void {
  const tagId = 'dsh-turn-fold/card'
  if (root.querySelector('style[data-plugin-css="' + tagId + '"]') !== null) return
  const tag = root.createElement('style')
  tag.dataset.pluginCss = tagId
  tag.textContent = CSS
  root.head.appendChild(tag)
}

const CSS = [
  '.dtfc-card{list-style:none;border:1px solid var(--dsw-alias-border-l1,#e6e6e6);border-radius:16px;background:var(--dsw-alias-bg-card,rgba(255,255,255,.5))}',
  '.dtfc-header{display:flex;align-items:center;gap:8px;width:100%;padding:12px 16px;background:none;border:none;cursor:pointer;text-align:left;font:inherit;color:var(--dsw-alias-label-primary,#1a1a1a)}',
  '.dtfc-headText{flex:auto;display:flex;flex-direction:column;gap:2px;min-width:0}',
  '.dtfc-name{font:var(--dsw-font-m-strong-15,600 15px/22px system-ui)}',
  '.dtfc-description{font-size:12px;line-height:18px;color:var(--dsw-alias-label-tertiary,#8a8a8a)}',
  '.dtfc-chevron{flex:none;color:var(--dsw-alias-label-secondary,#3d3d3d);transition:transform .15s ease}',
  '.dtfc-cardOpen .dtfc-chevron{transform:rotate(180deg)}',
  '.dtfc-body{padding:0 16px 16px;display:flex;flex-direction:column;gap:12px}',
  '.dtfc-field{display:flex;flex-direction:column;gap:6px}',
  '.dtfc-head{display:flex;align-items:center;justify-content:space-between;gap:8px}',
  '.dtfc-checkRow{display:flex;align-items:center;gap:8px;font-size:14px;line-height:22px;cursor:pointer}',
  '.dtfc-hint{font-size:12px;line-height:18px;color:var(--dsw-alias-label-tertiary,#8a8a8a);margin:0}',
  '.dtfc-badges{display:flex;align-items:center;gap:6px}',
  '.dtfc-badge{font-size:11px;line-height:16px;padding:1px 8px;border-radius:99px;background:var(--dsw-alias-badge-bg,rgba(77,107,254,.1));color:var(--dsw-alias-state-focus,#4d6bfe)}',
  '.dtfc-reset{font-size:12px;line-height:18px;padding:2px 8px;border-radius:8px;border:1px solid var(--dsw-alias-border-l1,#e6e6e6);background:none;cursor:pointer}',
  '.dtfc-reset:disabled{opacity:.5;cursor:default}',
  '.dtfc-footer{display:flex;justify-content:flex-end;gap:8px;align-items:center}',
  '.dtfc-failed{flex:auto;margin:0;font-size:12px;line-height:18px;color:var(--dsw-alias-state-error-primary,#e5484d)}',
  '.dtfc-discard,.dtfc-save{font-size:13px;line-height:20px;padding:4px 14px;border-radius:10px;border:1px solid var(--dsw-alias-border-l1,#e6e6e6);background:none;cursor:pointer}',
  '.dtfc-discard:disabled,.dtfc-save:disabled{opacity:.5;cursor:default}',
  '.dtfc-save{background:var(--dsw-alias-accent-solid,#4d6bfe);border-color:transparent;color:#fff}',
  '.dtfc-readOnly{margin:0;font-size:12px;line-height:18px;color:var(--dsw-alias-state-warning-primary,#f5a524)}',
].join('\n')
