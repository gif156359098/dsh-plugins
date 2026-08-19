# Agent 规则（供 AI 助手开发/修改本仓库时遵守）

> 优先级：本文件 > 项目 README。每次改动插件前先通读，尤其「UI 一致性」一节——
> 这是反复犯过的错误（见「教训记录」）。

## 通用

- 本仓库是 DSH 私有插件 monorepo：每个插件双面包（host `src/index.ts` + 浏览器 `src/client/`）。
- 依赖版本对齐运行环境：`@deepseek-ai/*` 0.1.0-rc.7、cordis 4.0.1、schemastery 3.18.1。
- client 改动 → `pnpm build` 自动热更；host 改动 → 重启 `dsh web`。
- 修改后必须 `pnpm build && pnpm typecheck`；`pnpm test`（vitest）在 DSH 沙箱内会因
  fork/exec EPERM 无法运行，需在普通终端执行，但改动前先用 grep 确认测试不依赖被改符号。
- 思考与注释默认使用简体中文，代码与专业名词保留原文。

## UI 一致性（最高优先级，反复犯错项）

**所有插件 UI（尤其是「设置 → 插件配置」里的设置卡片）必须与 DSH 官方 Web UI 风格一致**，
任何新写/重写的卡片、弹窗、按钮、徽标都不得自行发明样式。

### 正确做法

1. 官方样式来源：`@deepseek-ai/dsh-client-ui-settings-plugins`（`node_modules/.pnpm/.../lib/client.js`
   中 `PluginCard.module.css` + `fields.module.css` 的编译产物，以及 `lib/types/client/*.d.ts`）。
   该包运行时只导出类型，组件不可 import，因此做法是**逐字镜像其 CSS**（结构与设计 token 完全一致），
   只把哈希类名前缀换成插件专属前缀（如 `dtfc-`、`dts-`、`atf-`）。
2. 已获批准的参考模板（直接照抄改前缀即可）：
   - `dsh-at-file/src/client/card-styles.ts`（`atf-` 前缀）
   - `dsh-turn-status/src/client/card-styles.ts`（`dts-` 前缀）
   - 对应 TSX：`dsh-at-file/src/client/AtFileSettingsCard.tsx`、`dsh-turn-status/src/client/StatusCard.tsx`
3. 必须使用的官方 design token（禁止硬编码 hex、禁止旧 token）：
   - 卡片容器：`--dsw-alias-border-l2`、`--dsw-alias-bg-layer-3`、展开态 `--dsw-alias-bg-layer-2`、
     hover 边框 `--dsw-alias-label-dimmed`、`border-radius: 12px`
   - 文字：`--dsw-alias-label-primary`（标题/正文）、`--dsw-alias-label-secondary`、
     `--dsw-alias-label-tertiary`（描述/提示）
   - 强调/焦点：`--dsw-alias-brand-primary`（focus-visible outline）、checkbox `accent-color:
     var(--dsw-alias-button-info-fill)`
   - 徽标/胶囊：`--dsw-alias-bg-module-platform` + `--dsw-alias-label-secondary`、
     `border-radius: 999px`、11px/500/17px
   - 主按钮：`background: var(--dsw-alias-label-primary); color: var(--dsw-alias-bg-layer-3)`，
     `border-radius: 8px`、padding 5px 14px、13px/1.5；次要按钮透明底 + `--dsw-alias-border-l2`
   - 错误：`--dsw-alias-label-error`
4. 必须保留的交互细节：header hover/focus-visible outline、字段间 `border-top` 分隔、
   body 顶部与 footer 顶部 `border-top`、reset 为无边框链接式按钮（hover 变 `label-primary`）、
   disabled 态（opacity 0.4~0.6）、`prefers-reduced-motion` 时关闭 transition。
5. 卡片 JSX 结构：`<li class="*-card">` + header 按钮（name/description/pending 徽标/chevron 图标，
   chevron 用官方 `IconChevronDownOutline14` 同款 path 内联）+ 展开 body（readOnly 提示、
   字段行、footer 的 discard/save 按钮）。命名空间未就绪时静默不渲染。

### 禁止（旧风格，已废弃）

- `--dsw-alias-border-l1`、`--dsw-alias-bg-card`、`--dsw-alias-accent-solid`、
  `--dsw-alias-badge-bg`、`--dsw-alias-state-*`、`--dsw-font-*` 等旧 token
- 16px/10px 圆角、带边框的 reset 按钮、硬编码 `#e6e6e6`/`#4d6bfe`/`#fff` 等颜色

## 教训记录

- **2026-08（dsh-turn-fold v0.1.1）**：设置卡片 `card-styles.ts` 使用了旧 token
  （`--dsw-alias-border-l1`/16px 圆角/`--dsw-alias-accent-solid` 保存按钮等），与官方
  PluginCard 不一致；此前 dsh-at-file、dsh-turn-status 也曾犯同样错误。已全部改为官方
  PluginCard.module.css + fields.module.css 镜像（`dtfc-` 前缀）。**新卡片一律以
  dsh-at-file/dsh-turn-status 的 card-styles.ts 为模板，禁止再自造样式。**
