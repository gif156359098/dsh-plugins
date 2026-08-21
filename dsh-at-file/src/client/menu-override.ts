// src/client/menu-override.ts
// 官方 rc.8 候选菜单（dsh-client-ui-input-trigger MenuView）为两列布局：
// itemName { flex: none; max-width: 40% } 给 description 让出 60%（仅当候选带
// description 时渲染）。@file 候选只有 name（完整相对路径、可能很长），不带
// description，于是路径被锁死在 40% 宽度内 ellipsis 截断，右侧 60% 大面积空白。
//
// 此覆盖让「无 description 的候选项」的 name 撑满整行；对带 description 的官方
// 候选项零副作用：其末位 span 是 description，本就 flex:1 + min-width:0，
// max-width 默认 100%，覆盖后渲染不变。
//
// 选择器只用稳定语义（listbox/option role + 末位 span），不依赖官方哈希 class。
const STYLE_ID = 'dsh-at-file/menu-override';
const CSS = `
[role="listbox"] button[role="option"] > span:last-child {
  flex: 1 1 auto;
  min-width: 0;
  max-width: 100%;
}
`;

export function injectMenuStyle(): void {
  if (typeof document === 'undefined') return;
  if (document.querySelector(`style[data-plugin-css="${STYLE_ID}"]`) !== null) return;
  const tag = document.createElement('style');
  tag.dataset.plugin = 'dsh-at-file';
  tag.dataset.pluginCss = STYLE_ID;
  tag.textContent = CSS;
  document.head.appendChild(tag);
}
