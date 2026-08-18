import type { FoldStats } from './fold-dom.js'

export const FOLD_BAR_ATTR = 'data-turn-fold-bar'

/** e.g. "6 次工具调用 · 2 次搜索"（搜索为 0 时省略；无工具返回空串）。 */
export function foldBarText(stats: FoldStats, t: (key: string, params?: Record<string, unknown>) => string): string {
  const parts: string[] = []
  if (stats.tools > 0) parts.push(t('fold.tools', { n: stats.tools }))
  if (stats.searches > 0) parts.push(t('fold.searches', { n: stats.searches }))
  return parts.join(t('fold.sep'))
}

export interface FoldBarOptions {
  turn: number
  text: string
  expanded: boolean
  label: string
}

export function buildFoldBar(opts: FoldBarOptions): HTMLButtonElement {
  const bar = document.createElement('button')
  bar.type = 'button'
  bar.setAttribute(FOLD_BAR_ATTR, String(opts.turn))
  bar.className = 'dtf-bar'
  bar.setAttribute('aria-expanded', String(opts.expanded))
  bar.setAttribute('aria-label', opts.label)
  bar.innerHTML =
    '<span class="dtf-leading" aria-hidden="true">⚙️</span>'
    + '<span class="dtf-text">' + escapeHtml(opts.text) + '</span>'
    + CHEVRON_SVG
  return bar
}

function escapeHtml(text: string): string {
  return text.replace(/[&<>"']/g, (c) => (
    { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!)
}

// ic_ds_chevron_down_outline_14 — pixel-identical to the official
// IconChevronDownOutline14 (dsh-client-ui-primitives), inlined so the plugin
// bundle stays dependency-free (same provenance as dsh-turn-status).
const CHEVRON_SVG = '<svg class="dtf-chevron" width="14" height="14" viewBox="0 0 14 14" fill="none" aria-hidden="true"><path d="M11.8486 5.5L11.4238 5.92383L8.69727 8.65137C8.44157 8.90706 8.21562 9.13382 8.01172 9.29785C7.79912 9.46883 7.55595 9.61756 7.25 9.66602C7.08435 9.69222 6.91565 9.69222 6.75 9.66602C6.44405 9.61756 6.20088 9.46883 5.98828 9.29785C5.78438 9.13382 5.55843 8.90706 5.30273 8.65137L2.57617 5.92383L2.15137 5.5L3 4.65137L3.42383 5.07617L6.15137 7.80273C6.42595 8.07732 6.59876 8.24849 6.74023 8.3623C6.87291 8.46904 6.92272 8.47813 6.9375 8.48047C6.97895 8.48703 7.02105 8.48703 7.0625 8.48047C7.07728 8.47813 7.12709 8.46904 7.25977 8.3623C7.40124 8.24849 7.57405 8.07732 7.84863 7.80273L10.5762 5.07617L11 4.65137L11.8486 5.5Z" fill="currentColor"/></svg>'

export function ensureFoldBarStyles(root: Document): void {
  const tagId = 'dsh-turn-fold/fold-bar'
  if (root.querySelector('style[data-plugin-css="' + tagId + '"]') !== null) return
  const tag = root.createElement('style')
  tag.dataset.pluginCss = tagId
  tag.textContent = CSS
  root.head.appendChild(tag)
}

const CSS = [
  '.dtf-bar{display:flex;align-items:center;gap:6px;width:100%;box-sizing:border-box;border:1px solid var(--dsw-alias-border-l1,#e6e6e6);border-radius:12px;background:transparent;color:var(--dsw-alias-label-secondary,#3d3d3d);font:var(--dsw-font-s-14,14px/24px system-ui);padding:5px 12px;cursor:pointer;text-align:left}',
  '.dtf-bar:hover{background:var(--dsw-alias-interactive-bg-hover-solid,rgba(0,0,0,.04))}',
  '.dtf-bar:focus-visible{outline:2px solid var(--dsw-alias-state-focus,#4d6bfe);outline-offset:1px}',
  '.dtf-leading{flex:none;font-size:13px;line-height:1}',
  '.dtf-text{flex:auto;min-width:0;text-overflow:ellipsis;white-space:nowrap;overflow:hidden}',
  '.dtf-chevron{flex:none;color:var(--dsw-alias-label-secondary,#3d3d3d);transition:transform .15s ease}',
  '.dtf-bar[aria-expanded="true"] .dtf-chevron{transform:rotate(180deg)}',
].join('\n')
