// 官方设计令牌与组件样式（与官方 UI 视觉一致）。
//
// 来源：@deepseek-ai/dsh-web-frontend dist/assets/index-*.css 编译产物
// （v0.1.0-rc.6），2026-08 提取。官方设计系统是 --dsw-* 语义令牌：
//  - 亮色/暗色分别定义在 body 与 body[data-ds-dark-theme] 上（官方自动切换）；
//  - 组件令牌（按钮/弹窗/卡片）直接引用这些语义令牌，随主题自动适配。
//
// 本包 UI 用与官方插件相同的方式注入 CSS：apply() 时挂一个
// <style data-plugin-css="@gif156359098/dsh-desktop/dsh-desktop.css">，
// 类名统一 dsd- 前缀。规则逐条对照官方组件 CSS：
//  - 设置卡片 = 官方 settings.plugin.item 的 PluginCard.module.css
//  - 字段行/按钮/徽标 = PluginCard + ValueField 字段样式
//  - 首次弹窗 = 官方 primitives Modal.module.css + Button.module.css
//  - 错误文案（status/dialogError）用官方 PluginCard/fields 同款 label-error；
//    成功态（chip/status success）用官方状态 token state-success-primary（官方
//    primitives StateDot/Toast 同族；--dsw-alias-state-*-primary 与其余弹窗 token
//    已在 @deepseek-ai/dsh-web-frontend@0.1.0-rc.7 dist/assets/index-*.css 中核实存在）

export const UI_CSS_TAG = '@gif156359098/dsh-desktop/dsh-desktop.css'

export const uiCss = `
/* ===== 设置卡片（官方 PluginCard.module.css 1:1） ===== */
.dsd-card{border:1px solid var(--dsw-alias-border-l2);background:var(--dsw-alias-bg-layer-3);border-radius:12px;list-style:none;transition:border-color .16s,background .16s}
.dsd-card:hover{border-color:var(--dsw-alias-label-dimmed)}
.dsd-card[data-open=true]{background:var(--dsw-alias-bg-layer-2);border-color:var(--dsw-alias-label-dimmed)}
.dsd-header{appearance:none;width:100%;font:inherit;color:inherit;text-align:left;cursor:pointer;background:0 0;border:0;border-radius:12px;align-items:center;gap:12px;padding:14px 16px;display:flex}
.dsd-header:focus-visible{outline:2px solid var(--dsw-alias-brand-primary);outline-offset:-2px}
.dsd-headText{flex-direction:column;flex:1;gap:4px;min-width:0;display:flex}
.dsd-name{color:var(--dsw-alias-label-primary);font-size:15px;font-weight:600;line-height:1.4}
.dsd-description{color:var(--dsw-alias-label-tertiary);font-size:13px;line-height:1.5}
.dsd-chevron{color:var(--dsw-alias-label-tertiary);flex:none;transition:transform .16s}
.dsd-card[data-open=true] .dsd-chevron{transform:rotate(180deg)}
.dsd-body{border-top:1px solid var(--dsw-alias-border-l2);margin:0 16px;padding-bottom:8px}
.dsd-body .dsd-row + .dsd-row,.dsd-body .dsd-row + .dsd-group,.dsd-body .dsd-group + .dsd-row,.dsd-body .dsd-group + .dsd-group{border-top:1px solid var(--dsw-alias-border-l2)}
.dsd-row{display:flex;align-items:center;justify-content:space-between;gap:12px;min-width:0;padding:12px 0}
.dsd-rowLabel{min-width:0;color:var(--dsw-alias-label-primary);flex:1;font-size:13px;font-weight:500;line-height:1.5}
.dsd-rowValue{color:var(--dsw-alias-label-secondary);font-size:13px;line-height:1.5}
.dsd-group{padding:14px 0 4px}
.dsd-groupTitle{color:var(--dsw-alias-label-secondary);margin:0;font-size:12px;font-weight:600;line-height:1.5}
.dsd-chip{white-space:nowrap;background:var(--dsw-alias-bg-module-platform);color:var(--dsw-alias-label-secondary);border-radius:999px;flex:none;padding:1px 8px;font-size:11px;font-weight:500;line-height:17px}
.dsd-chip[data-state=success]{background:color-mix(in srgb,var(--dsw-alias-state-success-primary) 10%,transparent);color:var(--dsw-alias-state-success-primary)}
.dsd-btn{appearance:none;font:inherit;cursor:pointer;border:1px solid transparent;border-radius:8px;padding:5px 14px;font-size:13px;line-height:1.5}
.dsd-btn:disabled{opacity:.4;cursor:default}
.dsd-btn:focus-visible{outline:2px solid var(--dsw-alias-brand-primary);outline-offset:1px}
.dsd-btnPrimary{background:var(--dsw-alias-label-primary);color:var(--dsw-alias-bg-layer-3)}
.dsd-btnSecondary{border-color:var(--dsw-alias-border-l2);color:var(--dsw-alias-label-secondary);background:transparent}
.dsd-btnSecondary:hover:not(:disabled){color:var(--dsw-alias-label-primary);border-color:var(--dsw-alias-label-dimmed)}
.dsd-toggle{flex:none;width:16px;height:16px;margin:0;accent-color:var(--dsw-alias-button-primary-fill);cursor:pointer}
.dsd-toggle:disabled{cursor:default;opacity:.4}
.dsd-toggle:focus-visible{outline:2px solid var(--dsw-alias-brand-primary);outline-offset:2px}
/* 下拉框选择器：逐字镜像官方 locale LanguageRow.module.css 的 .selector（Settings-Cell 图
   'Selector'：h36 r18 胶囊，hover 升交互底色；右侧 chevron 用官方 IconChevronDownOutline14
   同款 path，转 180° 表示展开态）。填充层级同 memory-center.module.css .selector：官方
   LanguageRow 位于面板（bg-layer-2）上，填充 bg-module-platform（dark #353638 = bg-layer-3）
   可见；本卡为插件设置卡（bg-layer-3 #353638）→ 同 token 在 dark 下同色隐身，故卡内行改用
   官方 button-elevated-fill（dark #43454a 亮一档、light 白）保证非聚焦即可见。 */
.dsd-selector{display:inline-flex;align-items:center;gap:12px;height:36px;padding:0 14px;border:none;border-radius:18px;background:var(--dsw-alias-button-elevated-fill);font:inherit;font-size:14px;line-height:22px;color:var(--dsw-alias-label-primary);cursor:pointer}
.dsd-selector:hover{background:var(--dsw-alias-interactive-bg-hover)}
.dsd-selector:focus-visible{outline:2px solid var(--dsw-alias-brand-primary);outline-offset:1px}
.dsd-selector svg{flex:none;color:var(--dsw-alias-label-caption);transition:transform .12s}
.dsd-selector[data-open=true] svg{transform:rotate(180deg)}
.dsd-status{margin:0;font-size:12px;line-height:1.5}
.dsd-status[data-tone=success]{color:var(--dsw-alias-state-success-primary)}
.dsd-status[data-tone=error]{color:var(--dsw-alias-label-error)}
.dsd-status[data-tone=muted]{color:var(--dsw-alias-label-tertiary)}
/* 服务地址行（2026-08-29 动态端口配套）：URL 文本可收缩省略 + 小型复制按钮 */
.dsd-url{min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;color:var(--dsw-alias-label-primary);font-size:13px;line-height:1.5;font-variant-numeric:tabular-nums}
.dsd-btnCopy{flex:none;border:1px solid var(--dsw-alias-border-l2);background:transparent;color:var(--dsw-alias-label-secondary);border-radius:8px;padding:2px 10px;font-size:12px;line-height:1.5;cursor:pointer}
.dsd-btnCopy:hover:not(:disabled){color:var(--dsw-alias-label-primary);border-color:var(--dsw-alias-label-dimmed)}
.dsd-btnCopy:focus-visible{outline:2px solid var(--dsw-alias-brand-primary);outline-offset:1px}

/* ===== 首次运行弹窗（官方 primitives Modal.module.css 1:1） ===== */
.dsd-overlay{position:fixed;inset:0;z-index:1000;display:flex;align-items:center;justify-content:center;padding:24px}
.dsd-mask{position:absolute;inset:0;background:var(--dsw-alias-bg-mask-1);-webkit-backdrop-filter:var(--dsw-mask-blur);backdrop-filter:var(--dsw-mask-blur)}
.dsd-dialog{position:relative;z-index:1;display:flex;flex-direction:column;gap:20px;width:min(380px,100%);padding:0 0 24px;overflow:hidden;border:1px solid var(--dsw-alias-border-inverted);border-radius:24px;background:var(--dsw-alias-bg-layer-2);box-shadow:var(--dsw-shadow-lv3)}
.dsd-dialogHeader{display:flex;align-items:center;justify-content:space-between;gap:8px;padding:22px 14px 12px 24px}
.dsd-dialogTitle{margin:0;font-size:16px;line-height:24px;font-weight:500;color:var(--dsw-alias-label-primary)}
.dsd-dialogClose{flex:none;display:inline-flex;align-items:center;justify-content:center;width:28px;height:28px;border:none;border-radius:8px;background:transparent;cursor:pointer;color:var(--dsw-alias-label-secondary)}
.dsd-dialogClose:hover{background:var(--dsw-alias-interactive-bg-hover)}
.dsd-dialogBody{margin:0;padding:0 24px;font-size:14px;line-height:22px;font-weight:400;color:var(--dsw-alias-label-primary)}
.dsd-dialogError{margin:0;padding:0 24px;font-size:12px;line-height:1.5;color:var(--dsw-alias-label-error)}
.dsd-dialogFooter{display:flex;align-items:center;justify-content:flex-end;gap:8px;padding:0 24px}
.dsd-dialogBtn{display:inline-flex;align-items:center;justify-content:center;gap:4px;border:none;border-radius:18px;height:36px;padding:0 14px;font:inherit;font-size:14px;line-height:22px;color:var(--dsw-alias-label-primary);background:transparent;cursor:pointer}
.dsd-dialogBtn:disabled{opacity:.4;cursor:not-allowed}
.dsd-dialogBtn:focus-visible{outline:2px solid var(--dsw-alias-state-business-primary);outline-offset:2px}
.dsd-dialogBtnOutline{border:1px solid var(--dsw-alias-border-l2);background:transparent}
.dsd-dialogBtnOutline:hover:not(:disabled){background:var(--dsw-alias-interactive-bg-hover)}
.dsd-dialogBtnGhost:hover:not(:disabled){background:var(--dsw-alias-interactive-bg-hover)}
.dsd-dialogBtnGhost:active:not(:disabled){background:var(--dsw-alias-interactive-bg-active)}
.dsd-dialogBtnPrimary{background:var(--dsw-alias-button-primary-fill);color:var(--dsw-alias-label-primary-foreground)}
.dsd-dialogBtnPrimary:hover:not(:disabled){background:var(--dsw-alias-button-primary-hover)}
`

/** 注入 UI 样式（幂等；与官方插件的 style 注入模式一致）。 */
export function injectUiCss(): void {
  if (typeof document === 'undefined') return
  if (document.querySelector(`style[data-plugin-css="${UI_CSS_TAG}"]`) !== null) return
  const tag = document.createElement('style')
  tag.dataset.plugin = '@gif156359098/dsh-desktop'
  tag.dataset.pluginCss = UI_CSS_TAG
  tag.textContent = uiCss
  document.head.appendChild(tag)
}
