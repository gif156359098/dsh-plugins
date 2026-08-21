import type { FoldStats } from './fold-dom.js'

export const FOLD_BAR_ATTR = 'data-turn-fold-bar'

/** e.g. "6 次工具调用 · 2 次搜索"（搜索为 0 时省略；无工具返回空串）。 */
export function foldBarText(
  stats: FoldStats,
  t: (key: string, params?: Record<string, unknown>) => string,
): string {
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
    '<span class="dtf-leading" aria-hidden="true">' +
    API_SVG +
    '</span>' +
    '<span class="dtf-text">' +
    escapeHtml(opts.text) +
    '</span>' +
    CHEVRON_SVG
  return bar
}

function escapeHtml(text: string): string {
  return text.replace(
    /[&<>"']/g,
    (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!,
  )
}

// ic_ds_api_outline_14 — pixel-identical to the official IconApiOutline14
// (dsh-client-ui-primitives): the GenericCommandCard leading glyph (>_ 方框),
// inlined so the plugin bundle stays dependency-free.
const API_SVG =
  '<svg class="dtf-api" width="14" height="14" viewBox="0 0 14 14" fill="none" aria-hidden="true">' +
  '<g transform="translate(0.6689 1.073)">' +
  '<path d="M11.4818 5.57813C11.4818 4.45301 11.4807 3.66237 11.4075 3.05908C11.3359 2.46953 11.2024 2.13852 10.9939 1.89441C10.9247 1.81341 10.8493 1.73801 10.7683 1.66882C10.5242 1.46033 10.1932 1.32686 9.60364 1.25525C9.00034 1.18198 8.20974 1.18091 7.0846 1.18091L5.57813 1.18091C4.45301 1.18091 3.66238 1.18198 3.05908 1.25525C2.46953 1.32686 2.13852 1.46033 1.89441 1.66882C1.81341 1.73801 1.73801 1.81341 1.66882 1.89441C1.46033 2.13852 1.32686 2.46953 1.25525 3.05908C1.18198 3.66238 1.18091 4.45301 1.18091 5.57813L1.18091 6.2771C1.18091 7.40218 1.18197 8.19288 1.25525 8.79614C1.32687 9.38553 1.46036 9.71674 1.66882 9.96082C1.73797 10.0417 1.81347 10.1173 1.89441 10.1864C2.13851 10.3948 2.46965 10.5275 3.05908 10.5991C3.66238 10.6724 4.45298 10.6735 5.57813 10.6735L7.0846 10.6735C8.20977 10.6735 9.00033 10.6724 9.60364 10.5991C10.1931 10.5275 10.5242 10.3948 10.7683 10.1864C10.8493 10.1173 10.9247 10.0417 10.9939 9.96082C11.2024 9.71674 11.3358 9.38553 11.4075 8.79614C11.4808 8.19288 11.4818 7.40218 11.4818 6.2771L11.4818 5.57813ZM12.6627 6.2771C12.6627 7.37222 12.6637 8.247 12.5798 8.93799C12.4942 9.64284 12.3133 10.2359 11.8928 10.7282C11.7834 10.8562 11.6637 10.9751 11.5356 11.0845C11.0434 11.5049 10.4511 11.6867 9.74634 11.7723C9.05525 11.8563 8.17999 11.8552 7.0846 11.8552L5.57813 11.8552C4.48273 11.8552 3.60747 11.8563 2.91638 11.7723C2.21157 11.6867 1.61933 11.5049 1.12708 11.0845C0.99901 10.9751 0.879281 10.8562 0.769898 10.7282C0.349454 10.2359 0.168506 9.64284 0.0828864 8.93799C-0.00101964 8.247 4.88512e-07 7.37222 6.47206e-07 6.2771L6.47206e-07 5.57813C6.47206e-07 4.48273 -0.00106163 3.60747 0.0828864 2.91638C0.168502 2.21168 0.349594 1.61928 0.769898 1.12708C0.879302 0.998981 0.998981 0.879302 1.12708 0.769898C1.61928 0.349594 2.21168 0.168502 2.91638 0.0828864C3.60747 -0.00106163 4.48273 6.47206e-07 5.57813 6.47206e-07L7.0846 6.47206e-07C8.17999 6.47206e-07 9.05525 -0.00106163 9.74634 0.0828864C10.451 0.168505 11.0434 0.349587 11.5356 0.769898C11.6637 0.879302 11.7834 0.998981 11.8928 1.12708C12.3131 1.61928 12.4942 2.21169 12.5798 2.91638C12.6638 3.60747 12.6627 4.48273 12.6627 5.57813L12.6627 6.2771Z" fill="currentColor"/>' +
  '<path d="M6.02607 5.50955L6.44306 5.9274L3.84284 8.52762L3.425 8.11063L3.00715 7.69278L4.77253 5.9274L3.00715 4.16202L3.84284 3.32633L6.02607 5.50955Z" fill="currentColor"/>' +
  '<path d="M9.23789 7.35397L9.23789 8.53488L6.96238 8.53488L6.96238 7.35397L9.23789 7.35397Z" fill="currentColor"/>' +
  '</g></svg>'

// ic_ds_chevron_down_outline_14 — pixel-identical to the official
// IconChevronDownOutline14 (dsh-client-ui-primitives), inlined so the plugin
// bundle stays dependency-free (same provenance as dsh-turn-status).
const CHEVRON_SVG =
  '<svg class="dtf-chevron" width="14" height="14" viewBox="0 0 14 14" fill="none" aria-hidden="true"><path d="M11.8486 5.5L11.4238 5.92383L8.69727 8.65137C8.44157 8.90706 8.21562 9.13382 8.01172 9.29785C7.79912 9.46883 7.55595 9.61756 7.25 9.66602C7.08435 9.69222 6.91565 9.69222 6.75 9.66602C6.44405 9.61756 6.20088 9.46883 5.98828 9.29785C5.78438 9.13382 5.55843 8.90706 5.30273 8.65137L2.57617 5.92383L2.15137 5.5L3 4.65137L3.42383 5.07617L6.15137 7.80273C6.42595 8.07732 6.59876 8.24849 6.74023 8.3623C6.87291 8.46904 6.92272 8.47813 6.9375 8.48047C6.97895 8.48703 7.02105 8.48703 7.0625 8.48047C7.07728 8.47813 7.12709 8.46904 7.25977 8.3623C7.40124 8.24849 7.57405 8.07732 7.84863 7.80273L10.5762 5.07617L11 4.65137L11.8486 5.5Z" fill="currentColor"/></svg>'

export function ensureFoldBarStyles(root: Document): void {
  const tagId = 'dsh-turn-fold/fold-bar'
  if (root.querySelector('style[data-plugin-css="' + tagId + '"]') !== null) return
  const tag = root.createElement('style')
  tag.dataset.pluginCss = tagId
  tag.textContent = CSS
  root.head.appendChild(tag)
}

// 与官方 chat 流的 DisclosureRow（ReasoningRow / ToolRow 同族）逐项对齐：
// 无边框透明底、16px 图标盒 + 14px glyph、14px/24px 行高、label token 色、
// 展开时 chevron 旋转；hover 只加深文字（官方行无 hover 背景），
// focus-visible 用品牌色 outline；prefers-reduced-motion 关闭过渡。
const CSS = [
  '.dtf-bar{box-sizing:border-box;display:flex;align-items:center;gap:6px;width:100%;min-height:24px;padding:0;border:none;background:transparent;color:var(--dsw-alias-label-secondary);font:400 14px/24px system-ui,-apple-system,"Segoe UI",sans-serif;text-align:left;cursor:pointer;user-select:none}',
  '.dtf-bar:hover,.dtf-bar:focus-visible{color:var(--dsw-alias-label-primary)}',
  '.dtf-bar:focus-visible{outline:2px solid var(--dsw-alias-brand-primary);outline-offset:1px;border-radius:4px}',
  '.dtf-leading{flex:none;display:flex;align-items:center;justify-content:center;width:16px;height:16px;color:var(--dsw-alias-label-tertiary)}',
  '.dtf-leading svg{display:block;color:var(--dsw-alias-label-tertiary)}',
  '.dtf-text{flex:none;min-width:0;max-width:70%;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}',
  '.dtf-chevron{flex:none;color:var(--dsw-alias-label-secondary);transition:transform .15s ease}',
  '.dtf-bar[aria-expanded="true"] .dtf-chevron{transform:rotate(180deg)}',
  '@media (prefers-reduced-motion: reduce){.dtf-chevron{transition:none}}',
].join('\n')
