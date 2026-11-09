# Proposal

## Why

在 the agent harness 里连续对话时，用户频繁需要复述同一批短句（“同意”“继续”“提交 commit”“跑一下测试”）。当前只有输入框的 ↑/↓ 历史回放可用，但历史里混着大量一次性长文本，真正的“常用语”被稀释，回放既慢又容易选错。用户需要的是移动端社交软件式的“快捷短语/快捷回复”：一处可维护的短语库，点一下就进入输入框（或直接发送），并且能像官方功能一样融入 composer 工具行，而不是另起一套悬浮窗。

同时，the agent harness 自 v0.2.1 起已提供官方全局快捷键服务（设置 → 通用设置 → 快捷键），插件可以注册命令、由官方设置页负责录制/冲突检测/持久化；这让“快捷短语”可以同时拥有鼠标入口和键盘入口，而不必自绘一套键位管理。当前仓库依赖仍停在 0.2.0-rc.2，尚未接入该服务，需要随本变更整体升级。

## What Changes

- 新增私有插件 `@gif156359098/dsh-quick-phrases`（host + client 双面包），提供：
  - **短语库**：手动维护的短语列表（增/删/改、排序、每条可单独覆盖“插入 / 直接发送”）；本地持久化在 `$DSH_HOME/plugins/dsh-quick-phrases/config.json`。
  - **工具栏入口**：composer 工具行（`conversation.input.left`，“+”与权限选择器之间）增加一个星芒图标按钮，点击展开短语面板。
  - **短语面板**：浮层列表，分组显示“我的短语”与“从历史提炼”，支持即时搜索、↑↓ 选择、Enter 插入、Ctrl/Cmd+Enter 直接发送、Esc 关闭；点行尾“即发”徽标可对单条直接发送。
  - **发送语义**：默认“插入到光标处”，可在设置中改为默认“直接发送”；单条短语可覆盖默认值。发送 = 先把短语插入当前草稿（保留已有内容）再提交，避免吞掉用户已写内容。
  - **官方快捷键**：通过 `ctx.shortcuts.register` 注册“打开快捷短语”命令，默认**不绑定**任何按键；绑定/冲突/持久化完全交给官方设置页。快捷键在编辑区（composer 内）生效。
  - **管理对话框**：设置页插件卡片内提供“管理短语”入口，支持列表 CRUD、默认动作切换、提炼参数配置。
- 新增**从历史提炼**能力：
  - 统计用户提交过的短句（≤20 字，可配），同一文本出现 ≥5 次（可配）后进入候选；
  - 面板“从历史提炼 · 高频前 20”分组展示（上限可配），每条显示出现次数；
  - 提炼结果可提升为手动短语、可单条删除/忽略；提供总开关（默认开）与“立即重新提炼”。
  - 仅在本机统计与存储，不上传。
- **BREAKING（仓库级）**：整仓库 `@deepseek-ai/*` 依赖由 0.2.0-rc.2 升级到 0.2.2-rc.1（6 个带官方依赖的 package.json + `pnpm-workspace.yaml` 的 `packageExtensions` 版本键 + AGENTS.md 版本行），根 `pnpm install`、`pnpm typecheck`、`pnpm build` 必须全绿；重扫官方客户端包新增裸导入并补 `packageExtensions`。
- 设置项（schemastery `Config`，走官方 `ctx.settings` 与 `SettingsForm`）：默认动作（insert/send）、提炼开关、短句长度上限、最小出现次数、提炼条数上限。
- 插件自管数据（短语列表 + 历史计数）走 host 侧 `config.json` + 官方 `ctx.webServer` 路由（`GET/PUT /quick-phrases/config`），路由挂在 `ctx.effect` 上保证 fiber 卸载即注销。

## Capabilities

### New Capabilities

- `quick-phrases`: 短语库的维护、composer 工具栏入口与短语面板交互（搜索/键盘/插入/发送）、官方快捷键命令注册，以及短语的本地持久化与设置项。
- `quick-phrase-mining`: 从用户提交历史中按长度/频次阈值提炼候选短句、上限截断、可删除/可提升，以及提炼开关与重新提炼。

### Modified Capabilities

（无：`openspec/specs/` 当前为空，本变更为两个新能力建立基线。）

## Impact

- **新增包**：`packages/dsh-quick-phrases/`（`src/index.ts` host、`src/client/` 浏览器半、`package.json`、`cordis.patch.yml`、`icon.svg`、`locale/{en,zh}.json`、`test/`）。
- **依赖升级**：仓库 6 个包 + `pnpm-workspace.yaml` `packageExtensions` + AGENTS.md 版本行，0.2.0-rc.2 → 0.2.2-rc.1；可能新增/调整官方客户端包的裸导入映射。
- **官方 API 使用**：`ctx.slots`（`conversation.input.left`、`conversation.input.overlay`、`plugins.bundle.config`）、`ctx.shortcuts.register`、`ctx.webServer.register`（包 `ctx.effect`）、`ctx.settings`、`@deepseek-ai/dsh-client-ui-primitives`（`Button`/`Input`/`Modal`/`SettingsForm`/图标）。
- **存储**：`$DSH_HOME/plugins/dsh-quick-phrases/config.json`（短语、历史计数、元数据）；设置值落当前 profile 的 `cordis.patch.yml`。
- **宿主进程**：新增 HTTP 路由与（可选）`session/event` 计数订阅；需在 `ctx.effect` 中注册并在卸载时撤销（避免 duplicate route）。
- **测试**：`test/` 单测 + `scripts/probes/quick-phrases.mjs` 浏览器探针（工具栏按钮存在、面板开合、键盘、插入/发送、设置卡片）。
