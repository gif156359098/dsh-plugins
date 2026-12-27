---
name: dsh-plugin-guide
description: 开发、修改或评审本仓库的 DSH 插件（UI 与 host/client 代码）时使用。覆盖官方 UI 规范（对齐、间距、图标、token/样式、圆角、响应式、插件图标）、工程规范（effect/生命周期、导出形态、边界校验、状态与存储、错误处理、文案）与插件开发流程（配置、工具、事件、服务、打包发布与本仓库 pnpm 脚本）。也用于回答「官方插件规范是什么 / 怎么写才统一」。
---

# DSH 插件开发规范（本项目 skill）

本 skill 把 DeepSeek Harness 官方仓库（`deepseek-ai/deepseek-harness` @ `9e7a0955`，2026-12-17）的 `.agents/skills/*`、`AGENTS.md`、`docs/core-guidelines/`、`docs/defensive-patterns/`、`docs/web-styling.md`、`docs/ui-radius.md` 与 `docs/user/develop/` 蒸馏成适用于**第三方插件 monorepo** 的约束。

## 权威优先级

1. 本仓库根 `AGENTS.md`（项目硬约束：UI 一致性、UI 代码风格、浏览器探针、打包发布等）
2. 本 skill 的 `references/*`（官方规范细化，二者重叠处 reference 中已标注「本项目 AGENTS.md 已有」）
3. 运行中安装版本的 `@deepseek-ai/*` 类型声明与宿主实测（API 面随版本变化，以实际安装为准）

## 何时读哪篇

按需加载，不要全文通读；一个任务只读相关的那几篇。

| 你要做的事 | 读这篇 |
| --- | --- |
| 新增 / 修改 UI、弹窗、表单、按钮、列表行；UI 评审 | `references/ui-ux.md`（入口：工作流与最小检查清单、视觉基础、组件几何、交互反馈、平台适配） |
| 对齐、居中、基线、树缩进、间距分组 | `references/ui-alignment-spacing.md` |
| 选择 / 复用 / 新画图标、图标按钮、tooltip、可访问标签 | `references/ui-icons.md` |
| token 归属、CSS Modules、颜色/主题、边框与层级材质、链接样式 | `references/ui-styling.md` |
| 圆角数值尺度、嵌套圆角与 hover、设置卡片材质 | `references/ui-radius.md` |
| 窄屏 / 移动端布局、截断省略、触摸与 hover、移动 tooltip、输入框 16px | `references/ui-responsive.md` |
| 插件图标 `icon.svg` 与详情页预览图 | `references/ui-artwork.md` |
| 插件导出形态、effect 生命周期、inject、边界校验、状态与事件、能力 seam、会话与客户端组件规则、测试 | `references/engineering.md` |
| 错误类型 / 错误码 / 空 catch、文案与 locale、label/title/description 分工 | `references/error-and-prose.md` |
| 从零写新插件：包组成、Config/Schemastery、工具、事件、服务、LLM adapter、打包发布与本仓库 pnpm 脚本 | `references/workflow.md` |

## 高频硬规则速览

- **注册即 effect**：`ctx.on()` / `register()` / `ctx.tools.register()` 等要么自动挂 fiber，要么必须接住 disposer 并交给 `ctx.effect(() => …, '<label>')`；否则 fiber 卸载（profile 热重载）后留下僵尸注册。
- **插件导出不得混用**：函数插件具名导出 `name / inject / Config / apply`（不要 `export default`）；服务插件 `export default class X extends Service`。
- **必需服务写 `inject`，可选服务用 `ctx.get(name)`**；模块顶层不做副作用、不用顶层 `await`。
- **配置必须可配置且可校验**：随部署变化的值做 `Config` 字段（Schemastery schema），不在代码里埋 `DEFAULT_*`；本仓库字段一律 `markVolatile()`，读取 `.get()` 并兜底默认值。
- **只在边界做运行时校验**（parser / config / 工具与模型 JSON / 持久化文件 / 进程 / 线缆）；同进程类型化边界信任 TS，不为静态类型已保证的值加兜底。
- **状态只在提交点发布**，共享状态必须有所有者（服务或实例字段），禁止模块级单例 / 全局 `current`。
- **错误**：带机器码的错误继承 `HarnessError`（`dsh-error`），`name` PascalCase 以 `Error` 结尾，`code` 为字面量 `UPPER_SNAKE_CASE`；空 `catch` 必须 `catch (_reason)` + 单语句 `try` + 同行理由注释。
- **UI 颜色/透明度改动必查明暗两主题**；**布局/间距/字号改动必查窄容器与长换行内容**；**交互动效改动必查 focus/disabled/loading/error/expanded/overlap 状态**；图标与旁边文字共用前景色。
- **颜色只用 `--dsw-alias-*` 语义 token**（禁止 hex / `white` / `black` / 静态色板），明暗差异用 `light-dark()`；`border` 发丝线一律 `0.5px`；高层级表面 `border: 0` + `--dsw-elevation-*`。
- **权重 ≤ 500**，字号 13px 是行/详情基准；不发明单元素字号。
- **响应式下限 390px**；`@media (hover: hover)` 之外不写 hover 依赖；截断必须可在别处看到完整内容，错误信息不得截断。
- **空 catch / 伪成功 / 静默跳过** 一律禁止；失败保留可见数据；不 toast pending。

## 变更本 skill

规则与官方同步时改对应 reference 并在文末更新来源 commit；不要把过程笔记写进本 skill（留在维护者本地笔记）。
