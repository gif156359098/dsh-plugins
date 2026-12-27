# UI 样式：token 归属、组件样式规则与材质

> 来源：deepseek-ai/deepseek-harness @ 9e7a0955（2026-12-17）：`docs/web-styling.zh.md`。本方为官方 `ui-theme` / `ui-renderer` 契约的第三方插件适用版：凡写「官方校验器」的规则在本仓库由样式守卫 + 浏览器探针替代；圆角数值与曲线见 `ui-radius.md`。本项目 `AGENTS.md` 已有：CSS Modules + 构建期哈希命名空间、禁止手写 CSS 字符串注入、`0.5px` 发丝线、禁止硬编码色与旧 token。

## 1. 职责归属

- `--dsw-*` 静态色阶、语义别名、排版、动效、渐变、阴影、滚动条样式与明暗主题偏好由官方 `ui-theme` 拥有；功能插件**使用语义别名，不得另定义全局主题或重定义 token**。
- 组件样式以 CSS Modules 放在组件旁；属于该组件布局/呈现约定的值可定义为组件局部自定义属性；共享颜色、排版、层级、动效属于主题。

## 2. 组件规则

- **先复用控件**：官方 `primitives` 是唯一跨功能包通道；有意的视觉差异做成它的一个 prop，而不是新拷贝一份。
- 使用 **CSS Modules + `clsx`**；不得引入组件库或 Tailwind。
- 功能组件使用 **`--dsw-alias-*` 语义 token**；不得复制静态色板值或写颜色字面量（hex、颜色函数、`white`、`black` 都禁止；`box-shadow` 值、遮罩属性、alpha 为 0 的字面量例外）。
- 明暗差异写成以主题变量为参数的 **`light-dark()`**（跟随主题在根元素设置的 `color-scheme`）；JavaScript 侧用全局 `useTheme`（组件）或 `ctx.theme.getTheme()` 与 `theme/change`（apply 层），只判断 `active.colorScheme`（`'light'` | `'dark'`），不判断可能为 `system` 的 `preference`，不判断主题 id。**不读写** `body[data-ds-dark-theme]`、`html[data-ds-theme-source]`。
- **字号必须与行高配对**；有匹配角色时用主题排版变量。
- 需要保留列结构时（源码文本、终端输出、diff 行）**不换行**；用共享滚动条样式，不写组件专用滚动条选择器。
- 呈现规则写在 CSS 里；React 内联 `style` 可以传组件局部自定义属性值，但不得编码主题分支。
- **带键选择器**：最右侧复合选择器必须由 class、id、属性或标签名指明目标，不靠无键 `:not()` / `:empty` / `:has()` 匹配；`:has()` 只写在被设置样式的元素自身。
- 插件样式表中的相对 `url()` 指向本包 `src/client/assets/` 中的文件（构建改写为包资源 URL）；保持 `data:`、`#fragment`、以 `/` 开头、带 scheme 的引用与空 `url('')` 不变；相对文件引用带片段或查询串会让构建失败；依赖包中的样式表不会被改写。
- **`:hover` 规则放在 `@media (hover: hover)` 内**（不依赖视口宽度）；选中、展开、按下、键盘焦点样式留在条件之外；无 hover 时操作保持可见或经明确控件到达；打开纯悬停预览的指针处理要忽略触摸；保留清晰的键盘焦点与 `prefers-reduced-motion` 行为。
- **圆角曲线**：支持的引擎继承 `ui-theme` 的全局超级椭圆；每个正圆 `border-radius`（`50%`、`100%` 或胶囊半径）必须配对 `corner-shape: round`，使圆/胶囊保持圆弧。
- **高层级表面**（菜单、浮层、对话框、面板、悬浮按钮、输入框）设 `border: 0` 并使用 `box-shadow: var(--dsw-elevation-panel)` / `var(--dsw-elevation-prominent)` / 输入框专用 `var(--dsw-elevation-soft)`：0.5px 发丝描边是第一层投影，`--dsw-elevation-stroke-color` 可按表面或状态重绑或抑制描边。**不得把 `--dsw-alias-border-*` border 与 elevation 投影配对**；状态色 border（warning 面板）保持真 border。
- **菜单**：下拉、上下文、子菜单、选择菜单一律用 `Menu`（自定义内容用 `MenuSurface` 包裹）；材质由 `--dsw-menu-surface-fill` 与 `--dsw-menu-backdrop-filter` 组成，功能样式不得覆盖两者；不得重定义 menu token。
- **模态**：设置、确认框等模态弹窗保留黑色半透明遮罩，不模糊背景（`--dsw-mask-blur` 为 `none`）。
- **浮层定位**：上下都放不下时保留与锚点的横向对齐；先试窗口内纵向范围，再试清除横向锚定的回退位置；每个候选都保留窗口边距与顶栏间距。`anchor()` 算出的 inset 保持线性，不包 `max()` / `clamp()`（Chromium 布局后才叠加滚动补偿，被钳制的值在 sticky/滚动容器里会漂移）。
- **发丝线**：中性 `--dsw-alias-border-*` 的平面边框与分割线一律 **`0.5px`**（按钮、输入框、卡片、行分割线、菜单分隔、markdown `hr`、竖向轨道线）；**dashed 记号与状态色 border 保持 `1px`**；spinner 圆环豁免。更宽的中性实线边框禁止。
- **链接**：可点击产物链接（markdown 锚点、文件引用、来源链接、产物 chips）用 `--dsw-alias-link` 着色、`font-weight: 500`、默认无下划线、hover/focus 为 3px offset 的点状下划线；紧凑 Thinking Markdown 保持 tertiary 色与默认点状下划线。带文字的锚点前置 `LinkIconMedium`（随 `currentColor`），已知外部站点用该站点标记而非地球；只包图片的锚点不带图形。

## 3. 输入能力（media 查询语义）

`pointer` 与 `hover` 描述浏览器选定的主指针，`any-hover` 考虑所有可用指针；三者都**不检测物理键盘**。

- `(pointer: coarse)`：依赖指针精度的呈现（触摸友好的控件与文本框尺寸）。
- `(hover: hover)`：CSS 悬停效果（保证触屏为主的布局无需悬停也能用）。
- JS 悬停预览：接受 mouse 进入时用 `(any-hover: hover)` 并忽略 touch 进入（触屏为主 + 外接鼠标也能预览）。
- 键盘焦点与快捷键提示按实际键盘交互显示，不依赖这些能力查询。

## 4. 圆角与设置卡片

圆角尺度、组件尺寸映射、正圆/胶囊例外、嵌套 hover 与设置卡片底色/描边统一见 `ui-radius.md`。

## 5. 审查组装后的设计

在整页或整个弹窗里综合判断材质、字体、圆角、响应行为、反馈与图案；统一比较范围内全部区域与同角色元素——组件分别合规组合后仍可能出现双描边、分组不一致或焦点被裁。
