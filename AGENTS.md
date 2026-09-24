# Agent 规则（供 AI 助手开发/修改本仓库时遵守）

> 优先级：本文件 > 项目 README。每次改动插件前先通读，尤其「UI 一致性」一节——这是反复犯过的错误。
> 教训的**完整现场记录**（取证过程、命令、日志、验证基线、被推翻的旧结论）归档在
> [`docs/lessons-history.md`](docs/lessons-history.md)；本文件只保留**规则与结论**，需要历史细节时再打开。
> 本文件受 65,536 B 工作区指令预算约束（见「教训记录」末尾「关于本文件的预算」），请保持精简。

## 通用

- 本仓库是 DSH 私有插件 monorepo：每个插件双面包（host `src/index.ts` + 浏览器 `src/client/`）。
- 依赖版本对齐运行环境：`@deepseek-ai/*` **0.1.7-rc.1**、cordis 4.0.4、schemastery 3.18.4。
  官方自 0.1.5-rc.2 起**客户端 UI 包发布时 dependencies 被整体剥掉**（0.1.7-rc.1 仍未修复），
  靠 `pnpm-workspace.yaml` 的 `packageExtensions` 复原——**每次升级都要同步该段的版本键，
  并重扫官方包新增的裸导入**（扫法与踩过的坑见教训记录）。
- client 改动 → `pnpm build` 自动热更；host 改动 → 重启 `dsh web`。
- 修改后必须 `pnpm build && pnpm typecheck`；`pnpm test`（vitest）在 DSH 沙箱内会因 fork/exec EPERM
  无法运行，需在普通终端执行；改动前先用 grep 确认测试不依赖被改符号。
- 包管理器统一 pnpm（pnpm workspace，根 `pnpm-workspace.yaml`）：**依赖安装只需根目录一次
  `pnpm install`**（单一 pnpm-lock.yaml，prepare 自动构建全部插件）；聚合命令 `pnpm build` /
  `pnpm typecheck` / `pnpm test` / `pnpm lint` / `pnpm format`。**禁止子目录独立 install、
  禁止提交 package-lock.json 或子目录 pnpm-lock.yaml。**
- 思考与注释默认使用简体中文，代码与专业名词保留原文。
- **发布状态：插件从未发布 npm，仓库内没有任何 npm 线上发布脚本**（verdaccio/registry
  模拟的 `publish-local` 已删除，勿引用）；npm 上架计划在插件稳定且 DSH 官方出正式稳定版后启动。
  开发期跨电脑同步用 `pnpm pack:local`（打包插件 → `dist-tgz/`，git-ignored）+
  `pnpm install:local`（从 tarball 安装、同版本强制重装）；正式分发用 git 直装
  （`scripts/publish-git.mjs` → `release/<pkg>` 分支）与 link 直连。
- **废弃插件一律 `git mv` 归档到 `packages-archived/`**：归档目录不纳入 pnpm workspace（根
  install/build/typecheck/test 自动排除，DSH 内测期升级不再被废弃代码卡住）；package.json 保留
  `dsh.retired` 标记（`scripts/lib/package-discovery.mjs` 令打包/安装/发布脚本自动跳过，显式指定
  时警告后仍可执行）；已在 `.prettierignore` 与 eslint ignores 中。归档时顺手清掉根 `scripts/` 的硬引用
  与 `dist-tgz/` 残留 tarball（退役过滤只认 `packages/` 扫描结果）。恢复维护：把目录移回
  `packages/` + 根 `pnpm install`（移回前删掉目录内 node_modules/lib 等生成物）。

## 开发环境工具（根目录统一）

- Prettier（`.prettierrc.json`：无分号/单引号/2 空格/printWidth 100/LF）+ ESLint 9 flat config
  （`eslint.config.mjs`：@eslint/js + typescript-eslint recommended + eslint-config-prettier）+
  `.editorconfig` + `.gitattributes`（eol=lf，工作区与仓库统一 LF）；VS Code 已配置保存时
  Prettier 格式化 + ESLint 自动修复（推荐扩展见 `.vscode/extensions.json`）。
- 根命令：`pnpm lint` / `pnpm lint:fix` / `pnpm format` / `pnpm format:write`；
  **提交前 `pnpm lint && pnpm format` 须通过**（docs/ 历史文档与 pnpm-lock.yaml 不在格式化范围）。

## 浏览器端自动验证（无头 Chrome + CDP）

**客户端行为一律自己跑断言，不要让用户手动点开页面复现。** 这条已固化为一套入仓库的工装：
`scripts/browser-probe.mjs`（CLI）+ `scripts/lib/browser-probe.mjs`（CDP/Chrome/场景库）+
`scripts/lib/browser-auth.mjs`（认证 cookie 现签）+ `scripts/probes/*.mjs`（场景：conversation-window /
plugins-card / input-history / drag-freeze / turn-status）。它复用 `verify-dsh-local-patches.mjs` 同一份认证逻辑，
无第三方依赖（Node 内置 fetch/WebSocket）。
**理由**：运行时事实（槽位是否被占用、DOM 契约、滚动锚定、console 异常）静态读代码看不到；
一条命令就能拿到硬证据，用户不必当测试机；场景脚本入库后改插件/改补丁都能重跑同一断言。

### 常用命令

```bash
node scripts/browser-probe.mjs --check-auth                        # 自检：能现签认证 cookie（不打印任何密钥）
node scripts/browser-probe.mjs --scenario conversation             # 当前会话视口指标（滚动位置/行数/折叠行/「加载更早」按钮）
node scripts/browser-probe.mjs --scenario plugins-card --bundle dsh-turn-fold   # 打开侧栏「插件」页并断言配置表单
node scripts/browser-probe.mjs --eval "document.title"             # 任意求值（默认先等应用外壳就绪，--no-wait 关闭）
node scripts/browser-probe.mjs --script scripts/probes/conversation-window.mjs   # 复杂场景（多步 + 断言）
# 另有 --wait/--poll/--click-text/--wait-text 等即时断言开关（见 --help）
```

选项：`--origin`（默认 `http://127.0.0.1:3080`）、`--port`（默认 9333，同端口复用实例）、`--profile`、
`--headful`（默认 `--headless=new`）、`--keep-open`、`--assert-no-errors`（有未捕获异常即退出码 1）。
`--script` 的脚本以 `default async ({ session, options, waitFor }) => 结果` 形式导出；
未识别的 `--foo-bar 1` 会以 `options.fooBar` 透传给脚本。

### 稳定 DOM 契约（用 data 属性，别用哈希类名）

| 选择器                                                       | 含义                                                                                                                        |
| ------------------------------------------------------------ | --------------------------------------------------------------------------------------------------------------------------- |
| `[data-conversation-scroll]`                                 | 会话滚动容器（`scrollTop/clientHeight/scrollHeight` 都在它身上）                                                            |
| `[data-chat-flow]`                                           | 会话行容器；其子节点 `[data-chat-flow-key]` 是**会话行**                                                                    |
| `[data-turn-process-hidden]`                                 | 被官方折叠隐藏的行                                                                                                          |
| `[data-conversation-content]` / `data-content-phase`         | 会话主体与其阶段                                                                                                            |
| `[data-conversation-header-corner]` / `[data-composer-seat]` | header 角落与输入区席位                                                                                                     |
| `[data-slot]`                                                | 官方槽位挂载点（每个 slot 一个）                                                                                            |
| `[data-turn-process] > span`                                 | 回合过程按钮内的**可见**状态文案（0.1.7 起；旧 `div[role=status][aria-live=polite]` 已缩成 visuallyHidden，仅供屏幕阅读器） |

官方「加载更早」按钮的定位**按结构**：`[data-chat-flow]` 下**不属于任何 `data-chat-flow-key` 行**的
包裹层里的第一个 `button`（按文案定位会随语言失效）。

### 已知限制与对策

- **DSH 没有会话 URL**（`dsh-web-frontend/dist/assets/index-*.js` 里 `pushState`/`replaceState`/`location.pathname`/`#/` 全 0 命中）
  ⇒ 不能靠 `--path /session/<id>` 直达会话。**探针 profile 首次要手动种一次**：`--headful --keep-open`
  启动 → 点「选择工作区」→ 选工作区 → 打开一个**有历史**的会话 → 之后复用该 `--profile`。
- **新 profile 打开的是"空白新会话"**（`[data-conversation-scroll]` 在、`[data-chat-flow-key]` 为 0）：
  场景脚本必须显式判断并给出原因，否则会把"没会话"误判成"功能失效"。
- **页面是异步渲染的**：CLI 默认先等外壳就绪；刚导航完就读 `document.body.innerText` 会撞 null。
- **场景假设 UI 处于可达状态**：拿不到目标元素时场景**返回诊断**（如 `visibleTitles`）而不是干等超时——
  看到诊断先 `--eval` 看页面状态再决定怎么导航。
- **冻结/卡顿类复现必须用真实可见窗口**（`--headful`）：headless 复现不了 browser 进程自旋与真实
  拖拽卡顿，只能做功能断言（DOM/滚动位置/console）；我自己的 headful 窗口也可能不上屏合成。

### 铁律（安全与边界）

- **绝不重启、也绝不结束用户的 `dsh web` 与浏览器**（会中断正在进行的工作）；工装只回收
  **自己 launch** 的那个 Chrome（`--keep-open` 时保留复用，复用来的实例不杀）。
- 清理临时实验服务器/窗口时按**端口查 PID**再结束，不要按进程名批量杀（`chrome.exe` 里有用户的浏览器）。
- **认证 secret 只现签不落字**：任何诊断输出都不得包含 cookie 值（`--check-auth` 只报名字与长度）。
- 探针 profile 放系统临时目录；实验页面/日志放 `/tmp/...`，**都不入库**。
- 对**用户正在使用的窗口**只能用 `--no-navigate`（`Page.navigate` 会切会话、清页面状态）；启动前
  清掉调试端口上的遗留实例（否则 `--headful` 会被"复用"而不产生窗口）。
- 服务端与浏览器端是两件事：`verify-dsh-local-patches.mjs` 只证明"服务端发的是补丁后的 bundle"，
  浏览器端行为一律用本节的工装断言 —— 两者互补，都要跑。

## UI 代码风格统一（React）

- **所有插件 client 的 React UI 一律使用 JSX 语法糖，文件扩展名 `.tsx`**；禁止手写
  `jsx()/jsxs()`（`react/jsx-runtime`）或 `createElement()`。构建已配置 `--jsx=automatic`，
  两种写法运行时等价，但 `@types/react` 18 的 `jsx(type, props: unknown)` 签名会**绕过全部属性
  类型检查**，只有 JSX 语法糖才能暴露真实类型错误（见教训记录：recharts Tooltip content）。
- 判断是否已统一：grep `from ['"]react/jsx-runtime['"]` 与 `\bjsxs?\(\s*[A-Za-z"']`，命中即违规
  （docs/ 下历史计划文档除外）。
- **样式一律 CSS Modules（`.module.css`）+ 构建期 lightningcss 编译**（官方 dsh-css 同构：
  `[hash]_[local]` 哈希类名 + `data-plugin-css` 去重注入 + 类名映射）；禁止手写 CSS 字符串常量 +
  `ensureCardStyles()` 式手动注入。注入到**任意 Document root** 的全局样式（如 fold-bar）走非 module
  `.css` + `cssModules: false` 分支（类名不哈希、仅全局注入），见
  `packages-archived/dsh-turn-fold/src/client/fold-bar.css`。

## UI 一致性（最高优先级，反复犯错项）

**所有插件 UI（尤其是「插件」页里的插件配置表单）必须与 DSH 官方 Web UI 风格一致**，
任何新写/重写的表单、弹窗、按钮、徽标都不得自行发明样式。

### 正确做法

0. **插件配置的落点是侧栏「插件」页的 `plugins.bundle.config`（0.1.6-alpha.2 起）**：本仓库每个插件
   本身就是一个组合包（package.json 的 `dsh.bundle.patch` + profile 的 `dsh.profile.bundles` 里逐个列着），
   按**组合包名**注册即可，配置渲染在该组合包页面的「描述与行之间」；官方另提供 `plugins.row.config`
   （键 `<包名>#<行 id>`，用于组合包内**某一行**，该行会多出一个「配置」控件）与 `plugins.item`
   （list，**官方插件专用**，已被 ui-settings-plugins 的四个宿主平面配置页占用）。**设置里的「插件」
   分区只保留只读清单**（官方 ui-settings-plugin-inventory）——插件配置不放那里。注册样板：
   `ctx.slots.inject('plugins.bundle.config', () => ctx.slots.register({ name: 'plugins.bundle.config',
key: '<包名>', locale: NS, inject: () => face }, Component))`，并从
   `@deepseek-ai/dsh-client-ui-plugin-manager/client` 做 **type-only import** 拉入
   `SlotMap['plugins.bundle.config']` 声明（不加则注册处编译失败）。
1. 官方样式来源：`@deepseek-ai/dsh-client-ui-settings-plugins`（`lib/client.js` 里
   `fields.module.css` + `PluginConfigForm.module.css` 的编译产物，以及 `lib/types/client/*.d.ts`）。
   该包运行时只导出类型、组件不可 import，做法是**逐字镜像其 CSS**（结构与设计 token 一致），以
   `.module.css` 源码 + 构建期哈希 scoping 承载（见「UI 代码风格统一」），类名无需插件前缀。
   **0.1.6-alpha.2 起官方已删除 `PluginCard.module.css`**（插件配置页整体改版）：配置表单的页脚/主按钮
   在 `PluginConfigForm.module.css`（**无「放弃修改」按钮**的形态）；`fields.module.css` 仍在，但字段
   分隔线与输入框边框改 `0.5px`（`--dsw-alias-border-l2` / `--dsw-alias-border-l4`）、错误色改
   `--dsw-alias-state-error-primary`，并新增 `helpButton`/`help`。**本仓库四个插件的配置表单已全部
   改为 PluginConfigForm 同构（无卡片外壳）。**
   **0.1.7-alpha.1 起官方把设置表单本身做成了 primitives 组件**：`SettingsForm`（外壳：unavailable
   文案 / 只读提示 / 失败提示 / 保存按钮）+ `SettingsValueField`（文本·数字·密钥单行输入）+
   `SettingsFormModel`（暂存·脏标记·覆盖标记·校验·保存·失败），全部从
   `@deepseek-ai/dsh-client-ui-primitives` 具名导出（官方 dsh-client-ui-settings-web-search 即此形态）。
   **有设置项的插件一律优先用它们，不要再自绘表单外壳与状态机**；官方控件只有「文本/数字/密钥」
   三种形态——布尔开关、多行列表这类控件官方没有，此时保留自绘字段行（turn-status 即此例），
   但外壳（保存/失败/只读/不可用）仍应尽可能交给 `SettingsForm`。
2. 已获批准的参考模板（照抄即可，官方同构哈希类名）：
   - **配置表单（0.1.6-alpha.2 起的最新基准）**：`packages/dsh-turn-status/src/client/card.module.css` +
     `StatusCard.tsx`；同款还有 `dsh-input-history`（`settings-card.module.css` + `settings-card.tsx`）、
     `dsh-usage-stats`（`usage-card.module.css` + `usage-card.tsx`）
   - 弹窗类：`dsh-turn-status` 的 `dialog.module.css` + `generate-dialog.tsx`；`dsh-mcp-manager` 按组件拆
     `mcp-section/mcp-row/mcp-editor/mcp-modal/mcp-test-dialog.module.css`；`dsh-usage-stats` 按组件拆
     `usage-card/trigger/dashboard/charts.module.css`（recharts 第三方类用 `:global(...)` 包裹）
   - 全局样式参考：`packages-archived/dsh-turn-fold/src/client/fold-bar.css`（非 module，类名不哈希）
3. 必须使用的官方 design token（禁止硬编码 hex、禁止旧 token）：
   - 表单容器：`.form { flex-direction: column; display: flex }`（**无边框、无底色、无圆角**）
   - 字段行：`.field { gap: 6px; padding: 12px 0; display: flex }`；`.field + .field` 用
     `0.5px solid var(--dsw-alias-border-l2)` 分隔；footer 用 `padding-top: 16px`
   - 输入框：`0.5px solid var(--dsw-alias-border-l4)` + `--dsw-alias-bg-layer-3`、`height: 34px`、
     `border-radius: 8px`；focus-visible 边框 `--dsw-alias-brand-primary`
   - 文字：`--dsw-alias-label-primary`（标题/正文）、`--dsw-alias-label-secondary`、
     `--dsw-alias-label-tertiary`（描述/提示）
   - 强调/焦点：`--dsw-alias-brand-primary`（focus-visible outline）、checkbox `accent-color:
var(--dsw-alias-button-info-fill)`
   - 徽标/胶囊：`--dsw-alias-bg-module-platform` + `--dsw-alias-label-secondary`、
     `border-radius: 999px`、11px/500/17px
   - 主按钮：`background: var(--dsw-alias-label-primary); color: var(--dsw-alias-bg-layer-3)`、
     `border: 1px solid transparent`、`border-radius: 8px`、padding 5px 14px、13px/1.5；
     次要/链接式按钮（如「恢复默认」）透明无边框 + `--dsw-alias-label-secondary`
   - 错误：保存失败 `--dsw-alias-label-error`（`PluginConfigForm.failed`）、字段校验
     `--dsw-alias-state-error-primary`（`fields.invalid`）
4. 必须保留的交互细节：字段间 `0.5px` `border-top` 分隔、保存按钮 disabled 态（opacity 0.4）、
   链接式按钮 hover 变 `label-primary`、focus-visible outline。
5. 配置表单 JSX 结构（官方 PluginConfigForm 同构）：`<div class="*-form">` + **可选**的 readOnly
   提示（`<p role="status">`）+ 字段行 + footer（失败提示 `<p role="status">` + 主按钮 `.save`）。
   **没有折叠头、没有 chevron、没有「未保存」徽标、没有「放弃修改」按钮** —— 官方契约是
   「只有保存才写入；离开页面即丢弃全部暂存编辑」，故模型随组件挂载/卸载生灭，`.save` 的 disabled
   条件是 `!dirty || invalid || saving`。命名空间未就绪时渲染 `unavailable` 文案（`<p role="status">`）
   而不是静默不渲染。**表单不自绘标题/图标/面包屑**——那是页面的职责。
6. **交互原子一律 import 官方 primitives（不再逐字镜像 CSS）**：`@deepseek-ai/dsh-client-ui-primitives`
   的运行时组件可直接用，**第三方插件 bundle 在运行时也能解析它**（2026-09-18 真机验证，console 零报错）：
   `Button`（primary/ghost/outline/toolbar × md36/sm28）、`Input`、`Checkbox`、`Switch`、`Tag`、
   `StateDot`、`Modal`、`Icon*Outline*`、**`TextShimmer`（"运行中"扫光动效，
   签名只有 `{ children: string; active: boolean; className?: string }`）**；自己的 `.module.css` 只写布局 +
   必要的几何对齐。**动效要挂到官方自有 DOM 节点上时组件用不上**（它只能渲染自己的 span）——此时逐字镜像
   它的 CSS，自己写 `data-text-shimmer` 与 `--dsh-text-shimmer-spread`（口径见教训记录 2026-09-22 扫光动效条）。
   **0.1.7-alpha.1 图标改名**：旧 `IconXxxOutline14/16`（数字 = **画布网格**，14 网格一族 22 个图标
   已整体删除、新版只剩 1 个）→ 新 `IconXxxOutlineRegular`（16 网格 / 1px 描边）与
   `IconXxxOutlineMedium`（16 网格 / 1.3px 描边），**尺寸改走 `size` prop**（默认 16）。迁移口径：
   `…Outline16` → `Regular`（画布与描边都对得上），`…Outline14` → `Medium`（画布没了，用重描边
   近似）。五个坑：
   1. **`Input` 的 `className` 落在最外层 wrapper `<span>` 上**（原生 input 在里面）——flex 比例等布局
      写在 wrapper 上；测试里查询也要改成 `.kvKey input`。
   2. **`Input` wrapper 是 `content-box`**：要贴官方字段的 `height:34px` 必须显式 `box-sizing:border-box`
      （否则比同屏官方字段高 1px）。错误态边框用 `.inputInvalid.inputInvalid.inputInvalid` 压过官方
      `.wrap:focus-within`（错误优先于聚焦）。**primitives 的 Input 是工具条形态**（32px / `bg-layer-1` /
      14px），**表单字段要按同屏官方配置表单 `fields.module.css` 基准**（34px / `bg-layer-3` / 13px）
      覆盖几何与底色，否则同一页上下两种输入框高矮不一。
   3. **官方 `Modal` 没有焦点管理**（只有 portal + 遮罩 + Esc + `aria-modal`）：保留自己的焦点包装——
      打开聚焦对话框、关闭还原焦点、Tab 陷阱用 `boxRef.current.closest('[role="dialog"]')` 拿到官方
      对话框（官方自绘的关闭按钮也在陷阱内）、busy 时把 `onClose` 换成 no-op（一处同时禁用 Esc 与遮罩）。
      样板：`packages/dsh-mcp-manager/src/client/McpEntryModal.tsx`。
   4. **vitest 必须 inline 官方 client-ui 包**：它们自带 `.module.css`，externalize 后交给 Node 原生 ESM
      会报 `Unknown file extension ".css"`；`test.server.deps.inline` **收窄到实际用到的包名**（宽匹配
      `/@deepseek-ai\/dsh-client-ui-/` 会把整条依赖链塞进 Vite 管线、压爆其他包的 5s 超时用例）。
   5. **`StateDot`/`Tag`/`Switch` 不接受任意透传属性**（签名很窄）：别指望 `data-*` 穿透，断言用它们
      自己的 `data-state`/`data-tone`/`role="switch"`；自己的测试标记类直接 `className` 传。
7. **「管理台」型页面（不是配置表单）的形态**：页面已自绘包名/描述，条目只画**操作区标题行**（14px/500
   标题 + 12px secondary 计数 + 右侧主按钮）、行列表（`border-bottom: 0.5px` hairline、padding 12px 2px、
   末行无分隔）、空态与未就绪占位（`<p role="status">`，不静默留白）。行内动作用
   `Button size="sm" variant="ghost"`，危险动作是同款 + 本地 `.danger` 色类（双类名提高特异性）。

8. **插件图标（「插件」页卡片与行首的图标）走 manifest 声明，不写代码**：`package.json` **顶层** `icon`
   字段（官方 `DshPackageManifest.icon`），值是**相对 manifest 目录**的路径，扩展名限
   `.svg/.png/.jpg/.jpeg/.webp`、**≤256 KiB**、realpath 解析后必须仍在包目录内。读取器是官方
   `dsh-app-boot` 的 `readPluginMeta`/`iconOf`（经 dsh-plugin-manager 的 host 半下发给客户端），
   产出 **base64 data URL**；客户端用 `<img className="packageImage" width={size}>` 渲染（卡片 36 /
   行 30，外层是 48/40px + `border-radius:10px` 的瓦片，`object-fit:contain`）。**缺省或解码失败即
   回落官方 `PluginArtworkDefault`（行首回落 `PluginArtworkSubagent`）**——忘了配不会报错。
   三条硬约束：① **同时把图标加进 `files`**，否则 tarball 里根本没有；② 画布按官方 **36×36** 网格
   （与 `PluginArtwork*` 同格）；③ **`<img>` 里的 SVG 拿不到 `currentColor`、也不跟随页面主题**
   （DSH 主题不是 `prefers-color-scheme` 驱动）⇒ 颜色必须在 SVG 里定死，用**官方品牌色板**：
   主形 `#67C7FE → #3F77D8` 蓝色线性渐变，点缀 `#45D9E7` 青 / `#F2AF63` 橙（板来自官方实验包的
   `icon.svg` 实拍，非臆造）。**彩色图标一律纯填充、无描边**，形制抄那两个官方样例：单渐变整体填充
   （voice-input）或多色块面 + 渐变（agent-team）。本仓库 7 个插件已按此补齐（`packages/*/icon.svg`）。

9. **插件标题与描述的本地化走包内 `locale/<语言>.json`（官方 `readPluginMeta`），不是 README**：形状
   `{ "meta": { "title": "…", "description": "…" } }`，放 `locale/en.json` + `locale/zh.json`。宿主以
   `<包名>/locale/en.json` 为**锚点**、扫**同目录**下所有 `<语言>.json`（文件名须匹配
   `/^[A-Za-z]{2,8}(?:-[A-Za-z0-9]{1,8})*$/`），拼成 `{ en: 回退, zh: … }` 交给客户端按当前语言挑
   （官方 `resolveText`：先 `zh` 后 `en`）。**两条硬约束**：① `exports` 必须有
   `"./locale/*.json": "./locale/*.json"`——资源解析走 **Node 内部 ESM 解析器**，缺这条会
   `ERR_PACKAGE_PATH_NOT_EXPORTED`，而该错误被**当作"没有元数据"静默回退**到 `package.json` 的
   `description`（现象：图标、开关、插件本身都正常，只有文案还是中英混排）；② `files` 必须有
   `locale/*.json`。`package.json.description` 只写英文（回退 + npm 展示那一条）。缺 `locale/` 时
   `title` 回退成**包名**、`description` 回退成 manifest 描述。本仓库 7 个插件已按此补齐，
   钉子 `scripts/probes/turn-status.mjs` 同款手法可断言。**注意**：官方 `README.i18n.yaml` +
   `README.zh.md` 是它们仓库内的**文档双语配对记录**（供 `verify-translation-pairing` 脚本用），
   与插件页显示的文案无关——别照着那个做。

### 禁止（旧风格，已废弃）

- `--dsw-alias-border-l1`、`--dsw-alias-bg-card`、`--dsw-alias-accent-solid`、
  `--dsw-alias-badge-bg`、`--dsw-alias-state-*`、`--dsw-font-*` 等旧 token
- 16px/10px 圆角、带边框的 reset 按钮、硬编码 `#e6e6e6`/`#4d6bfe`/`#fff` 等颜色

## 教训记录（结论速查）

> 完整现场记录（取证过程、命令、日志、验证基线、被推翻的旧结论）见
> [`docs/lessons-history.md`](docs/lessons-history.md)，条目与本节一一对应。本节只留
> **症状 → 根因 → 规则/排查特征**。新教训：结论写这里，现场细节追加到该文档。按时间为序。

- **2026-08｜设置卡片用旧 token**：dsh-turn-fold 的 `card-styles.ts` 用了 `--dsw-alias-border-l1`/16px 圆角/`accent-solid` 等旧样式（dsh-at-file、dsh-turn-status 也犯过）。**规则：新卡片一律以 `packages/dsh-turn-status/src/client/card.module.css` 为模板（CSS Modules），禁自造样式、禁回退字符串常量写法。**
- **2026-08｜手写 `jsx()/createElement()` 绕过类型检查**：dsh-usage-stats 客户端与 dsh-desktop `index.ts` 手写 jsx-runtime，`props: unknown` 掩盖了 recharts `Tooltip` `content` 类型不匹配。**规则：`.tsx` + JSX 语法糖，禁手写 jsx/jsxs/createElement。**
- **2026-08｜壳项目误用 npm**：dsh-desktop-shell 带 package-lock.json + 平铺 node_modules。**规则：新目录一律 pnpm，禁 npm 锁文件。**
- **2026-08｜pnpm workspace 化**：此前 7 个目录各自独立安装。**规则：新插件放 `packages/`（`packages/*` 自动纳入），禁根目录新建 `dsh-*`、禁子目录独立安装/建锁文件。**
- **2026-08｜workspace 化构建回归**：prepare 报 `Cannot locate the esbuild binary package`——build.mjs 的 fallback 只扫插件自身目录的 `.pnpm`，虚拟存储却在 workspace 根。**修复：findPnpmRoot() 从插件目录向上查虚拟存储 + 按 esbuild 主包实际版本精确匹配二进制；改目录/依赖布局时注意构建脚本对 `.pnpm` 位置的假设。**
- **2026-08-25｜仓库 packages/ 化**：9 个 `dsh-*` 由根目录平铺收拢进 `packages/`。**规则：改目录布局必须同步所有包发现逻辑**（`scripts/publish-git.mjs`、`scripts/lib/package-discovery.mjs`、eslint/prettier 里按目录写死的 ignores）。
- **2026-08-25｜误删本地打包/安装能力**：清理 npm 发布残留时删掉了开发期仍在用的 `--pack-only` 路线，已重建为 `pack-local.mjs`/`install-local.mjs`。**教训：打包安装是开发工具、线上发布是发布工具，删脚本前先确认能力是否仍被工作流使用。**
- **2026-08-26｜壳最小化伪 resize 触发侧边栏折叠**：最小化时客户区收缩为 144×20，tao 仍发 `Resized`，壳无条件 `set_bounds` → 视口被迫 144×20 → DSH Web AppFrame 的 ResizeObserver 按 `width>0` 更新 → 触发 1024 断点自动折叠。**修复：Resized 处理器跳过 `is_minimized()`。规则：区分"用户真实 resize"与"最小化/隐藏等系统状态变更的伪 resize"；WebView2 视口被宿主 set_bounds 同步时没有浏览器的布局视口保护。**
- **2026-08-26｜tauri build script 缓存旧路径**：`packages/` 化后 cargo 缓存的 `tauri-*-permission-files` 仍指向旧路径 → `failed to read plugin permissions ... app_hide.toml`。**修复：删 `target/*/build/tauri-*` 与 `.fingerprint/`。特征：改目录布局后报"找不到旧路径文件"，先怀疑 build script 陈旧缓存，别怀疑文件系统/沙箱。**
- **2026-08-26｜改图标 exe 内嵌不更新**：tauri-build 未对 `icons/*` 声明 rerun-if-changed，复用了缓存的 `resource.rc`。**修复：build.rs 加 `rerun-if-changed`（icon.ico + source.svg）+ 清 `dsh-desktop-shell-*` 的 build/.fingerprint。规则："图标改了但任务栏没变"要查 exe 内嵌资源（ExtractAssociatedIcon 像素分析），不能只看 mtime。**
- **2026-08-28｜新增 tauri 命令漏登记 ACL**：前端 invoke 永远失败，还被 `.catch` 静默吞掉。**tauri v2 自定义命令有两处登记，缺一即被 ACL 拒绝：① `build.rs` 的 `AppManifest::new().commands(&[...])`（决定 `permissions/autogenerated/<cmd>.toml` 生成）；② `capabilities/default.json` 的 permissions 引用。特征：新命令 + invoke 静默失败 + autogenerated 无对应 toml。**
- **2026-08-28｜封面期交互污染窗口记忆**：封面小窗（640×400）的拖动/缩放被节流落盘，覆盖上次退出记忆。**修复：`ShellState.window_state_applied` 标记，仅在 `restore_window_state` 应用后才放行落盘。第一版用 `current_state.is_none()` 判断"封面期"是错的（启动即 push loading）——判断启动过渡期要用专门的生命周期标记。**
- **2026-08-28｜拖拽中切换，窗口恢复被 move loop 覆盖**：封面期按住标题栏拖动时端口就绪，`restore_window_state` 被 Windows move loop 覆盖或部分生效（`is_maximized=true` 而矩形仍 656×408），且开头就置位标记进一步污染落盘。**修复：恢复移入后台线程——用 `GetAsyncKeyState(VK_LBUTTON)` 等松手，应用后校验实际矩形（位置/尺寸 ±2px；maximized 还需 outer≈工作区 ±32px；"状态对、矩形错"判为未生效并重试），确认后才置位并推 ready。** 复现脚本要点见存档。
- **2026-08-31｜0.1.2-alpha.2 两坑**：① **settings service 必须 `ctx.inject(['settings'], …)` 动态注入**——apply 里直接 `ctx.settings` 抛 `cannot get property "settings" without inject`（并行加载下 6/8 插件稳定崩）；**访问任何异步 service 一律用 ctx.inject**。② **dsh web 强制 token 认证**：启动 stdout 打印 `dsh web: <url>?token=<t>`，浏览器必须经该 URL 换签名 cookie（1 天有效），裸地址一律 401；壳必须捕获 stdout 解析认证 URL（同进程插件可用 `connection.authenticatedUrl(baseUrl)`）。特征：页面报 "dsh web authentication required…"。
- **2026-09-01｜0.1.2-alpha.4 两处真破坏**：① `Session.events` 移除 → 用 `seq`/`eventAt(seq)`/`snapshotEvents()`/`ownEvents()`；**duck-typed `SessionLike` 直接用 `session.events` 会运行时 TypeError 而类型层不报错**（dsh-memsearch 中招）。② `SessionEvent.seq` 变 `BrandedNumber<'SessionSeq'>`、边界是 `SessionLogOffset`——**测试构造 mock 必须 `SessionSeq(n)` 包装**。升级流程：全仓库统一版本 → 根 `pnpm install` → `pnpm typecheck` → `pnpm build`。
- **2026-09-10｜右侧栏上线后窗口按钮避让静默失效**：官方"分栏/全屏/收起"渲染在右栏 tab 条最右端（dockkit chrome 席位），与壳窗口按钮块堆叠；而 `applyTopBarPad` 的判据（gap = 视口宽 − header 右缘）在右栏展开时天然归零 → pad=0。**修复：`applyStripChromePad` 给 `[data-dockkit-strip-chrome]` 加 margin-right**；dockkit 用稳定 data 属性（`data-dockkit-strip`/`-strip-tabs`/`-strip-fill`/`-strip-chrome`/`-pane`/`-split-button`），**不要动 strip/strip-tabs/strip-fill 的 padding**（参与分栏与省略计算）；面板开合只改属性，MutationObserver 必须加 `attributeFilter`。**避让只认一个容器时，官方 UI 任何"右上角主人轮换"都会静默失效。** 验证用 jsdom + stub 几何；改完必须重编译壳（该壳已随 dsh-desktop 归档到 `packages-archived/dsh-desktop-shell/`）。
- **2026-09-10｜header 动作组跑到面板中间（避让量符号写反）**：`pad = max(0, TOP_BAR_PAD + gap + 10)` 的加号应为 `- gap`（gap 越大越不该避让），右栏展开时算出 840，把动作组推到面板中部。**同处第二个坑：`pad === 0` 时写 `paddingRight='0px'` 照样覆盖 header 自身 CSS（实测 28px）→ 贴死面板右缘；修复：`pad > 0` 才写，否则置空串删除内联值。教训：`max(0, 常量 ± gap)` 先问"gap 变大该多避让还是少避让"并对照姊妹实现；用内联样式表达"我不管了"必须用空串删除，`0px` 是有效声明而非 no-op。**
- **2026-09-10｜pnpm 12 写回 lockfile 错位**：`ERR_PNPM_RESOLUTION_SHAPE_MISMATCH`（`@deepseek-ai/cosmokit` 条目被壳包条目覆盖）根因在 pnpm 12.3.4 自身——**一批 `file:` tarball 条目需重新解析时写回就会错位**；三种绕法（删 integrity / 对齐新 SHA / 留旧 integrity）分别导致失败或静默复用 store 旧内容。**修复：安装前整条摘除（`detachStagedTarballs`：importers 引用 + packages/snapshots 条目一起删）让 pnpm 走完整解析；自愈 `repairBrokenLockfile` 检测"registry 风格 key + `tarball: file:`"即备份删除重建。禁改 pnpm 管理的 lockfile 产物；先隔离复现再动真实 profile。**
- **2026-09-11｜通知重复：把"回合结束"当"任务完成"**：父会话因后台子代理结算反复 running 真→假，旧实现用"running 下降沿 + todo 全 completed"推断 → N 条通知。**修复：用官方信号静默判定——运行中的子代理后代（沿 parentId 聚合，语义照抄官方 `indexSubagentDescendants`）+ `jobsBySession` 未结束 job + inbox 排队 + `goal.phase==='active'` 都算"还在干活"；完成纪元锚定官方 `api-session/activity`（host 只对真人 user 消息发），发一次即关闭。** 同批：0.1.5 起会话行已无 `pendingInteraction`（迁到 `ctx.uiSession.pendingInteractions`），手写结构面导致通知静默失效——**消费官方客户端结构一律 type-only import 官方类型做编译期校验**；`remote`/`uiSession` 用 `ctx.inject` 动态注入而非硬 `inject` 数组。
- **2026-09-11｜0.1.5-rc.2 升级三坑**：① **只升一个包会炸**（pnpm 把其他插件 peer 也解析到 rc.2 → `dsh-session` 两份副本、`SessionId` 品牌类型不兼容）；**要升就整仓库升 + 一次根 install + typecheck**。② **客户端 UI 包发布时 dependencies 被剥光**（primitives 少 19 个，`import "anser"` 解析失败）→ `packageExtensions` 复原；特征：vitest 报 `Failed to resolve import <裸包名> from …/@deepseek-ai/<pkg>/lib/index.js` 时先 `npm view <pkg>@<ver> dependencies` 对比上一版。③ **根 `pnpm test` 并行偶发假失败**（本机资源竞争），先串行复跑再判定。
- **2026-09-12｜异步注入的结果被同步求值**：`ctx.inject(['uiSession'], c => { pendingFace = c.uiSession.pendingInteractions })` 的下一行就读 `pendingFace ?? 空快照`，而 **cordis 的 `inject()` 注册的是带依赖的 fiber，服务比 apply 晚 4~6ms 就绪** → 空快照永久生效，"权限申请/AI 提问"通知静默失效。**修复：桥的创建移进注入回调内部。教训：`x ?? 兜底` 与三目都在"写这一行"的时刻求值；要消费延迟到达的值，就在回调内部用它或包成惰性函数/稳定代理。** 钉子 `test/notify-arm.test.ts`（断言 apply 期间不得注册通知桥 effect）。**另注：运行中的 DSH 装的是 `dist-tgz/*.tgz` 快照而非仓库源码**——改客户端需 `pnpm pack:local && pnpm install:local`，或定点替换 `$DSH_HOME/profiles/web/node_modules/<pkg>/lib/`（**NTFS 硬链接，先删再拷**）；client bundle 按请求读，刷新页面即生效，host 侧才要重启。
- **2026-09-15｜`pnpm install:local` 报「'dsh' 不是内部或外部命令」**：脚本裸依赖 PATH，而 dsh 从 npm 全局迁到 pnpm 全局后 bin 目录变成 `%LOCALAPPDATA%\pnpm\bin`。**修复：`resolveDshInvocation` 多路解析——`DSH_BIN` → PATH 扫描（Windows 只认 `.cmd/.exe/.bat`）→ pnpm 全局 bin + 默认位置（pnpm 12 在 bin 目录不在 PATH 时连 `pnpm bin -g` 都拒绝执行）→ 全局安装里的 `lib/bin.js` 直调 node，并打印实际命中哪条。** 同日扩修三处同类假设：profile 位置改用 `resolveDshHome`（硬编码 `~/.dsh` 会在 `$DSH_HOME` 变化时静默清理旧 profile）；全局位置白名单补 bun/yarn + `npm prefix -g`；全新 `$DSH_HOME` 先让 dsh 自己初始化 profile 再写 overrides。**教训：跨机器/跨包管理器脚本必须显式解析目标可执行文件。**
- **2026-09-15｜0.1.6-alpha.1 打包侧两坑**：`packageExtensions` 版本键要随新版本改，且**官方新增裸导入照样炸**（primitives 新增 `import { structuredPatch } from "diff"` → vitest `Cannot find package 'diff'`，补 `diff: ^8.0.4`）。**扫法：虚拟存储目录名会截断，不能用完整包名匹配**——用 `-like '@deepseek-ai/dsh-client-ui-*'` 前缀匹配后进内层读 manifest 对比 dependencies。改 `packageExtensions` 后 Windows 报 `ERR_PNPM_PACKAGE_MANAGER_REMOVE_MODULES_DIR` 多为 VS Code 瞬时占用，直接重试（探测：能 `Rename-Item` 即无占用）。
- **2026-09-17｜整壳冻结的定性与处置边界**：大会话拖滚动条/分栏手柄时整壳冻结 30–140s（自愈、不丢数据），**根因在壳之外**——Chromium browser 进程忙循环（Chrome/Edge/WebView2 153.x 同构），壳内埋点只能看到"宿主阻塞在同步 WebView2 调用"这一表象。**规则：这类冻结只能靠壳外脚本采样定性，不要往壳里加埋点**（该壳已随 dsh-desktop 归档，细节见 lessons-history）。
- **2026-09-17｜0.1.6-alpha.2 两处真破坏**：① `settings.plugin.item` 槽随 `ConfigurablePluginsTab`/`PluginCard` 删除，插件配置搬到侧栏「插件」页；**`dsh-usage-stats`/`dsh-desktop` 的 `apply(ctx)` 是手写结构类型，slot 名不受编译器保护——改槽位必须手工核对，typecheck 不报错（dsh-desktop 因此静默失效过）**。② 会话状态源合并：会话行 `completed` 与 `ctx.uiSession.pendingInteractions` 双双移除 → `ctx.uiSession.sessionStatus`（`HostObservable<SessionStatusSnapshot>` = `ReadonlyMap<SessionId,{running,pendingInteraction,completionUnread}>`），dsh-desktop 改用官方 `UiSession` 类型断言（**字段再改名即编译错误**）。打包侧：`packageExtensions` 版本键同步 + primitives 新增裸导入 `simple-icons`；**改过 `packageExtensions` 后 `CI=true` 撞 `ERR_PNPM_LOCKFILE_CONFIG_MISMATCH`，须 `pnpm install --no-frozen-lockfile`**；本机下载可能只有 12 KiB/s——**没有输出不等于死锁**，用 `--reporter=append-only` 落盘看（`| Select-Object -Last N` 会缓冲到进程结束）。
- **2026-09-17｜插件配置落点是 `plugins.bundle.config`（纠正前一条的错误结论）**：错在把"不是官方插件"当成"不是组合包"。三个 slot 按**注册方**划分：`plugins.item`（list，**官方插件专用**，已被 ui-settings-plugins 占满）、`plugins.bundle.config`（keyed，键 = **组合包名**）、`plugins.row.config`（keyed，键 = `<包名>#<行 id>`）。**核查手法：读 `~/.dsh/profiles/<name>/package.json` 的 `dsh.profile.bundles`——自己的包在不在里面，决定能用哪些 slot。** 换 slot 必须同时换 UI 形态（官方契约：页面自绘标题/图标/面包屑、只有保存才写入、**没有放弃控件**；页脚只剩 `[失败提示][保存]`，disabled 条件 `!dirty || invalid || saving`）；注册要 type-only import `@deepseek-ai/dsh-client-ui-plugin-manager/client` 拉 `SlotMap` 声明。**三处"手写结构面"再次暴露**：根治改用官方 `Context as ClientContext`，改到之前**至少**把 `slot: string` 收紧为 `keyof SlotMap`。**删变量后必须 grep 残留引用**（删 `open` 后静默解析成全局 `window.open`，恒真不报错——"没报错"≠"没用到"）；flaky 与真失败分开（先复跑）。
- **2026-09-18｜mcp-manager / settings-sync 补齐迁移（先落点、后视觉）**：盘点要**按 profile 的 `dsh.profile.bundles` 逐个核**，不能凭印象（当时漏了两个包仍在注册 `settings.section`）。① **"编译通过但静默没注册"是头号风险**——注册钉子断言 `inject('plugins.bundle.config')` + `key === 包名` + **没有** `settings.section`，部署后再对已安装产物 grep 并与仓库构建比 SHA256；② **CSS Modules 类名引用 typecheck 抓不到**（删类后残留 `styles.input` → `className="undefined"`，UI 静默走形）→ `test/style-guards.test.ts`（类名定义↔引用双向校验、0.5px 边框、禁旧 token/硬编码色/死类）；③ 官方 primitives 的 `Input` 与官方配置表单字段不是同一基准（见「UI 一致性」第 6 条）；④ **浏览器把 0.5px 报成 1px**（`getComputedStyle().borderTopWidth`）——别据计算值判边框；⑤ `pnpm install:local` 会被运行中的桌面壳卡住（Windows 锁壳平台包）以 exit 1 退出，但**其余包通常已装完**，逐个 grep 产物核对，**也别为装包强杀壳**；⑥ **`Copy-Item` 覆盖 profile 的 bundle 必须加 `-ErrorAction Stop` 并断言字节数**（非终止错误会把失败演成成功），定点替换先删再拷（NTFS 硬链接）；⑦ 官方 primitives 在第三方 bundle 运行时可用（console 零报错），但 `Modal` 没有焦点管理、`StateDot/Tag/Switch` 不接受透传属性；⑧ **vitest inline 粒度影响性能**——宽匹配 `/@deepseek-ai\/dsh-client-ui-/` 会压爆其他包的 5s 超时用例，收窄到实际用到的包名。
- **2026-09-20｜"拖拽即卡死"定性为 Chromium UI 线程忙循环**：大会话拖滚动条/分栏手柄冻结 30–140s（自愈、不丢数据）；外部采样：浏览器主进程单线程 100% 单核、renderer CPU 几乎不增长。**六个零 JS 静态页对照实验**证明与前端 JS/CSS 无关（拖**原生滚动条**照样冻结），决定性变量是**被绘制/可命中测试的 DOM 子树重量**；四种隐藏（`display:none`/`visibility`/`content-visibility`/`hidden="until-found"`）全都不卡 ⇒ **官方折叠本身有效**，问题是门控 `&& !historyIncomplete` 把长会话折叠关掉了。**根因在 Chromium，本地只能"数量级削减"**：会话可见窗口 50→12（`loadThrough` 200→100）、折叠门控去掉 `!historyIncomplete`、折叠改**真卸载**（官方 `useSearchableHidden` 只挂 `hidden="until-found"`，节点仍在 DOM）。工具：`scripts/dsh-local-patches.mjs --apply|--revert|--version` + `verify-dsh-local-patches.mjs`；完整说明见 `docs/dsh-local-perf-patches.md`。**方法论：不要在"看起来等价"的机制上推断（hidden 是否等于不渲染），要用最小对照实验定论。**
- **2026-09-20｜dsh-turn-fold 0.2.0 复活重写四条经验**：复活步骤 = `git mv` 回 `packages/` → 删 `dsh.retired` → 删旧实现 → 根 `pnpm install`（归档目录不在 workspace，移回必须重装）。① **会话级"零 UI 探针"要挂 list 槽**：`conversation.session.header.corner` 是 **single 且官方已占用**，再注册抛 `single slot "…" already has a registration at priority 0 …`，**表现为页面一条未捕获异常、其余注册照常执行、功能表面正常**；改用 list 槽 `conversation.session.header.utilities`，且 **list 槽注册项必须有 `id`**（缺则 tsc 报 `Property 'id' is missing`）；槽位清单与 kind/scope 在官方 .d.ts 里可直接枚举，别靠猜。② 官方按钮**按结构定位不按文案**（文案随 locale 变）。③ 在途状态用官方快照字段（`SessionSnapshot.loadingOlder`/`running`）。④ **profile 是 live 加载，装插件不需重启 `dsh web`**（`patchReload: "live"`）——解除了"新插件必须重启、而服务正托管当前会话"的死结。
- **2026-09-20｜dsh-input-history 在 alpha.2 静默失效（两处独立根因）**：① 客户端读了已删除字段 `SessionListState.current` → 会话 id 恒空 → 按键守卫直接放行：**不发请求、不报错、功能全灭**。官方"当前会话"写法：`Object.values(state.byId).find(s => (s.retainedBy.mainView ?? 0) > 0)?.id`。**编译期没拦住的原因：`import type {}` 空绑定不保证把模块增强带进 TS program，且 `skipLibCheck: true` 会把内层 .d.ts 解析失败静默降级成 `any`——读不存在的字段照样全绿；消费官方客户端结构一律用"具名" type-only import。** ② host 漏填必填的 `ConnectionFetchRoute.requestBody` → `requestBodyMode()` 得 `undefined` → 对 GET 走 streaming 分支 → `TypeError: Request with GET/HEAD method cannot have body.` → 裸 400。**判别特征：插件路由返回"裸 400"（无 body、无 content-type、无 CSP 头）**；官方 `/api/file` 的 400 带 body，不存在路由是 404。`assertFetchRoute` 不校验该字段 ⇒ **duck-typed 接口抄官方签名时漏一个必填字段就是静默的运行时 400**。钉子 `scripts/probes/input-history.mjs`。**修完 host 必须重启 `dsh web`**（host 路由注册在进程内存里）。
- **2026-09-20｜浏览器探针两坑**：① **`[role=treeitem]` 同时匹配工作区行与会话行**（project 行 `aria-expanded`、session 行 `aria-selected`）——不过滤会点到分组头，**点它只折叠/展开分组、不切会话**，断言于是在**上一个会话**上照常通过；候选与点击一律用 `[role=treeitem][aria-selected]`。② **composer 草稿按会话持久化在 `localStorage['dsh.conversation.<sessionId>']`**，↑ 回忆必然改草稿 → 会给用户留残稿；场景必须自带草稿卫生：**草稿非空就跳过该会话**、跑完清回空、并**读 localStorage 核对落盘值也空了**（只读 DOM 会得到假绿）。另：**别打开正在运行的会话**（流式内容会把 `Runtime.evaluate` 拖到 60s 超时）。
- **2026-09-21｜拖拽尺寸手柄卡顿：官方其实已节流**（纠正 09-18 收尾里"未节流"的措辞）：`DragHandle` 用 rAF 合并 pointermove、`onPointerUp` 还会 cancelAnimationFrame。真正成本在下游：`AppFrame` 的 `ResizeObserver → actions.setViewportWidth(width)` + `AppFrame` 订阅 `layoutInfo.viewportWidth` ⇒ **每拖拽帧重渲染整棵三栏框架**；conversation 有 8 处 `flushSync`、全仓库 `startTransition`/`useDeferredValue` **0 处** ⇒ 流式更新是同步优先级、不给拖拽让路。**"某条交互路径卡"要先分清"事件太密"还是"每帧渲染成本太高"——前者查节流，后者查订阅关系。** 落地：dsh-turn-fold 0.3.0 的 `dragFreeze`（默认关闭）。工装侧：① 对用户正在用的窗口**只能用 `--no-navigate`**；② `/json/list` 多标签时**必须优先选 DSH 那个**（否则挂到 about:blank，"装上了却读不到数据"）；③ **遗留无头实例会占着调试端口，使 `--headful` 被"复用"而不产生窗口**——先清端口旧实例；④ **headless 合成拖拽复现不出真实卡顿**（~10ms/次、60fps）⇒ 冻结类问题必须在真实可见窗口复现。
- **2026-09-21｜"冻结没管住布局"：width 被 flex-basis 忽略**：`[data-chat-flow]` 是 flex 子项，主轴尺寸由 `flex-basis` 决定 ⇒ 只写内联 `width` 静默失效（**冻结瞬间宽度确实等于原值，肉眼与 `getBoundingClientRect` 都看不出，只有拖动后才暴露**）。**规则：给容器"钉尺寸"必须钉布局实际采用的那一维**（flex 用 `flex-grow/shrink/basis`，grid 用 `grid-area`/`justify-self`）；**一律用 flex 长手属性**（简写 `flex` 的 `removeProperty('flex')` 清不干净）。**验收指标要选对："正文容器宽度是否跟随列宽"才是判据，"行数"只在跨过换行边界时才变**（A/B：容器 835→745 而行数仍 19 ⇒ 只看行数会把"没生效"误判成"生效"）。探针种数据已自动化（`scripts/probes/drag-freeze.mjs`）：hero 判定 `[data-composer-seat] button[aria-label="选择工作区"]`，点击后**弹窗不是 `role=dialog`**、条目是 `button[class*="_item_"]`；会话行 `[class*="sessionRow"]`，选行要**同时排除"进行中"与"最近几分钟"**；**`--keep-open` 窗口跨 pwsh 调用留不住** ⇒ 种数据与断言必须在同一次运行内完成。**次日结论（重要）：该方案已被用户试用半天后否决——句柄 UI 跟随指针移动而正文宽度被冻结不变 ⇒ 两者错位、UI 重叠；已整体回退（删实现与其单测、删 `dragFreeze` 设置项与文案、版本回 0.2.0、清 `settings.yaml` 键、定点换回 profile 产物），只保留不依赖插件开关的测量工装 `scripts/probes/drag-freeze.mjs`。教训：要给"拖拽期间省渲染"，先看**有没有控件跟随指针**——"把被拖对象的布局钉住"必然错位；可行方向是"让次要内容暂停更新"（如流式刷新让路）。**
- **2026-09-20｜dsh-input-history 第二轮：↑/↓ 往返"第二次就不对" + 空行越按越多（同一根因）**：插件草稿读 `editable.innerText`，而 Lexical 编辑面"视觉为空"时 innerText 是 `"\n"`（官方草稿是 `""`）⇒ `liveDraft` 被当成非空：① 最新条目按 ↓ 走"越过最新"哨兵位（徽标 0/n 却仍显示最新条目）；② 离开导航把 `"\n"` 写回 Lexical → 每轮多一个空段（blocks 1→2→5→14）。**修复：官方权威草稿是 `SessionInput.state`（`InputState.draft`），改为"官方 store 优先 + DOM 兜底 + 统一空白归一"，空→空不写回**（`setDraft('')` 会重建空段）；新增 `src/client/draft-source.ts`（10 条单测）。**探针必须做往返断言**（↑ 后**一次 ↓ 必须回到空草稿且徽标隐藏**，块数/高度不随轮次增长）——只断言"↑ 能回忆出文本"会漏掉整类状态机 off-by-one。**教训：别用 `innerText` 当"用户输入的文本"——它把视觉为空读成 `"\n"`、把块结构读成额外换行；能用官方状态就别读 DOM，读 DOM 也必须在边界处归一。**

- **2026-09-21｜折叠锚定守卫的最终形态（0.2.3 → 0.2.4，用户否决了会"劫持滚动条"的版本）**：第一版按"锚点行屏幕位移"修正 + 用"最近 300ms 有无用户输入"判断用户是否在滚动——用户实测"离底部 80px 往上滚一点，插件把滚动条强行拉回当前节点的折叠起始处"：**根因是基准只在 mutation/1 秒自检时更新，用户滚上去之后第一条变更落地时的基准还是滚动前的 ⇒ 把"用户位移"当成布局位移修正回去**。最终规则：① 基准只在**用户输入（wheel/pointerdown/keydown/touchmove）停手后**刷新（不再是滚动事件驱动）；② 滚动刚发生 250ms 内（含触摸惯性）不介入；③ 输出中（`[data-streaming]`）不介入；④ 判据回到**锚点行屏幕位移**（官方对"上方插入内容"的锚定补偿到位时该值为 0，不会重复补偿）。**验证（真实浏览器）**：滚动 80px 后再触发分页+折叠（20 行新增 / 12 行折叠）drift **0**（不再劫持）；原有 4 步滚动场景仍是 −80（点击按钮自身的输入窗口把那次修正吞掉了）。**教训：任何"跟随用户滚动"的基准都必须由用户输入驱动刷新，绝不能由滚动事件驱动——官方自己的锚定补偿也发滚动事件，两者不可区分。**
- **2026-09-21｜"往上滚动加载更早后停错轮次"= 翻页后继续折叠，官方门控正是为此存在**：用户报告"滚一点点想停在 49 轮，最终停在 44 轮"。工装 `scripts/probes/paging-fold-anchor.mjs`（**完全不滚动**、只点官方「加载更早」，量"停手瞬间视口顶部那一行"的屏幕位置漂移）实测：**补丁 ② 应用**时新增 1 行、折叠 +3 行 ⇒ 漂移 **−80px**（≈3 行折叠高度）；**回退 ②（官方 `!historyIncomplete` 门控）**时新增 **20 行**、折叠 +1 ⇒ 漂移 **0px** ⇒ **官方对"上方插入内容"的锚定补偿是精确的，漂移只来自翻页后继续折叠**（改高度却没有补偿）。**规则：折叠类补丁必须先排除"用户正在往回阅读时改高度"这一副作用；官方把 `hasMore` 时的折叠一刀切关掉，不是偷懒而是滚动稳定性的保护。**
- **2026-09-21｜回收善后必须"逐帧钉底"，单帧量到的是旧高度**：用户报告"会话输出刚好结束时同时触发了节点折叠与节点回收 ⇒ 对话区高度已变，滚动条停在底部之上"。根因：`recycle()` 是 `resync()` 完成后**只在一个 rAF 里钉一次底**，而 resync 的重渲染与回合收尾折叠都在其后才落地 ⇒ 那一帧量到的 `scrollHeight` 是旧值。修法：① 回收后**逐帧钉底**，直到高度连续 3 帧不变（≤2s 观察窗）或用户交互（pointerdown/keydown/wheel/touchmove）立即放弃；② **"内容高度还在变"视为活动**（布局未稳定不做回收），把回收推后一个完整 delay，避免与折叠撞在一起。钉子 `test/window-controller.test.ts` 三条（**旧实现下必红**：`expected 3000 to be 3500`）；真机审计：回收后 5 秒内 20 次采样全程 `离底部距离 = 0`（13 个折叠行在场）。**规则：任何"异步重建后钉滚动位置"的动作都要等到布局稳定，单帧/单次定时器一律不可靠。**
- **2026-09-21｜"切走再切回会话，聚焦在倒数第二个节点"= 官方恢复保存的滚动偏移（不是插件）**：用户描述切回正在后台完成的会话后，滚动与右侧节点导航都停在**倒数第二个用户节点**。实验（工装 `--scroll-up-before-switch`）：离开前把视图从底部上移 400px、后台内容再长 364px，切回后离底部 = **764**（≈400+364），且**第一帧仍在底部、随后被恢复逻辑拉上去**；同一时刻插件的动作数 **0**，隐藏会话也不挂探针 ⇒ **官方切回会话时恢复该会话保存的滚动偏移，而非一律贴底**；没在跑的会话期间没有新增内容，偏移恰好是底部，所以看起来正常。**规则：排查"切会话回来位置不对"要区分"保存的偏移被原样恢复"（官方语义）与"有人在过程中动了视图"——量"第一帧位置 + 期间的动作日志"即可分辨。**

- **2026-09-22｜0.1.7-alpha.1 升级（settings 服务整体重写 + 会话区重构）**：① **settings namespace 改为 profile 插件条目 id**（官方 dsh-settings：`ns: entry.options.id`；本仓库是 `dsh-turn-status`/`dsh-input-history`，不再是 `turn-status`）：`installSection`/`SettingsProvider`/`SettingsScope`/`SettingsScopeBinder`/`settings/updated` 全删，**schema 改由 Loader 从插件模块导出的 `Config` 自动收集** ⇒ host 注册代码整块删、客户端 `ctx.settingsScope.bind({namespace})` → `ctx.configForms.get(条目 id)`、写入 `scope.set(f, v)` → `ConfigForm.mutate(ops)`（单次 revision 栅栏的原子写；**resolve false = host 拒绝、reject = 传输失败，两者都要处理**）。**`inject` 数组里的 `'settingsScope'` 必须删**——声明一个不存在的服务会让整个插件 fiber 不激活。② **字段必须 `.volatile()`，否则设置页恒显示「不可配置」**：官方 volatileForm 在没有任何 volatile 字段时把整条描述符丢弃 → 客户端 snapshot `status:'unavailable'`（看起来像插件没装；静默、无异常、typecheck 不报）。`SchemaOutput<T,'volatile'>` = `Volatile<T|undefined>`（`.required().volatile()` 才是 `Volatile<T>`）⇒ 读值一律 `.get()` 并兜底 schema 默认。③ 配置自管型插件（mcp-manager / settings-sync / usage-stats / desktop）**别再注册"存在性"空 schema**，NS/Config/注册块直接删；管理台的就绪判定改看自身数据面（mcp-manager 改看 list 请求成败）。④ **`SessionListState.jobsBySession` 删除，且 0.1.7 的 `ctx.jobs` 花名册只覆盖被观察的会话**（官方 job 流按会话引用计数，ui-jobs 只观察当前打开的会话），host 侧也不再为全会话投影 job 事实 ⇒ 通知桥的"后台 job 还在跑"只能**尽力而为**（少报 = 最坏早发一条通知，不会漏发）。⑤ 图标改名：旧 `IconXxxOutline14/16`（数字 = **画布网格**；14 网格 22 个图标已整体删除、新版只剩 1 个）→ `IconXxxOutlineRegular`（16 网格 / 1px 描边）/ `IconXxxOutlineMedium`（1.3px），**尺寸改走 `size` prop**。⑥ `MessageSourceMap` 不再有通用 `plugin` kind：每个生产者在自己模块 `declare module '@deepseek-ai/dsh-llm'` 合并自己的 kind（官方 `dsh-tools` 的 `tool-registry` 即此写法）。⑦ 打包：`packageExtensions` 版本键同步 + 官方新增裸导入 `@deepseek-ai/dsh-client-store`（immer/zustand）与 `dsh-util-workspace-path`，`diff` ^8 → ^9；**验证手法：从官方包"自己的目录"向上解析它的 bare import**（从插件目录解析必然失败，那是 pnpm 隔离的正常表现，别误判成 packageExtensions 没生效）。⑧ 构建脚本防呆：源码里出现 `/\.css(?!\.mjs)['"`)]/`即报错（**注释里写`X.module.css`也会中招**）；删了`src/**`里的文件必须删`lib/`（`.css-src/`留着旧副本会炸 prepare）。⑨ 新 import primitives 的包必须补`vitest.config.ts`的`server.deps.inline`，否则 Node 原生 ESM 报 `Unknown file extension ".css"`。
- **2026-09-22｜0.1.7-alpha.1 会话区重构：状态文案锚点从 div[role=status] 挪进回合过程按钮**：两条根因同时成立 —— ① 旧的可见锚点被缩成 `span.visuallyHidden`（仅屏幕阅读器、无时长），**可见**文案搬进 `<button data-turn-process><span class="…label">深度求索中，用时 12s</span><svg/></button>`，新锚点用官方 data 属性 `[data-turn-process] > span`（chevron 是 svg 不会误选）；② 匹配必须从**精确相等**改**前缀匹配**（官方把「用时」拼进**同一文本节点**、**每秒重渲染**）。配套：短语与后缀分开记（`WeakMap<Element,{phrase,suffix}>`）以免吃掉时长；**英文模板 `"Deep diving for "` 必须单列候选**——带省略号的 `"Deep diving..."` 不是它的前缀；真实 zh 值「深度求索中」**不带省略号**（旧 fixture 的 `深度求索中...` 是臆测值）。**排查手法：读官方 bundle 的 JSX 定位锚点（`dsh-client-ui-chat/lib/client.js` 搜 `aria-live`/`deepDiving`）+ 真实 DOM 打 `outerHTML` 复核，别猜选择器。** 钉子 `scripts/probes/turn-status.mjs`（**不依赖真实回合**：直接注入官方运行中文案，断言换短语 + 时长保留 + 已结束回合未改写，跑完还原）。
- **2026-09-22｜回合状态文案的扫光动效（官方 TextShimmer 回补）**：官方 `TextShimmer` 仍在 primitives 里、0.1.7 仍在用（工具步骤标题、命令卡片摘要），只是回合过程按钮的 label 不再挂它。三个关键点：① 动效只认 `data-text-shimmer` 属性 + 类名，渐变是 `currentColor` 三段（中间 `color-mix` 淡出）——**不是"彩色渐变"而是同色扫光带**；② **`--dsh-text-shimmer-spread` 必须按"文本长度 × 8px"写入**（官方口径），缺了它 `calc()` 整条失效 ⇒ **属性在、样式在、视觉全无**；③ 关闭时**三个痕迹都要清**（类名 + 属性 + 自定义属性），回合结束按钮复用同一节点、只清一半会让「已完成工作」继续扫光；**别把"我们自己写进去的短语"误判成"回合结束"**（我们那次写入也触发 characterData，无条件撤会让动效刚开就被自己关掉）。CSS 逐字镜像官方 `TextShimmer.module.css`（漂移由 `test/shimmer-style.test.ts` 守卫）；探针断言**计算样式**而非属性——**CSS Modules 会给 keyframes 加哈希前缀**（实测 `-SL4fq_dsh-text-shimmer`），断言按"包含"匹配。
- **2026-09-22｜插件描述中英混排 → 官方 locale 机制（含一个 Node 解析缓存坑）**：机制与两条硬约束见「UI 一致性」第 9 条。三个排查点：① `exports` 缺 `"./locale/*.json"` 时 `ERR_PACKAGE_PATH_NOT_EXPORTED` 被**当成"没有元数据"静默吞掉**（症状：原样显示中英混排那串，其余一切正常、零报错）；② **别照着官方 `README.i18n.yaml`/`README.zh.md` 做**，那是它们仓库的文档双语配对记录，插件页不读；③ **新加的 `exports` 子路径在已运行的宿主进程里读不到**（Node ESM 解析器按目录缓存 `package.json`）⇒ "profile live 加载、改插件不用重启"**只对代码成立**。**定位手法（可复用）：给三个可能来源各写一个互斥标记（`package.json` / `locale/en.json` / `locale/zh.json`），看页面显示哪个就知道读到了哪一层**——本次显示 package.json 的值，一步锁定"locale 没被读到"而非"写错了"。同理：**判断"官方某效果走的是不是同一条路径"要查渲染组件**——官方那 5 个"官方插件"是 `ItemCard`（文案来自各自注册的 `plugins.item` 槽），只有实验包才是 `PackageCard`（走 `locale/`），只看截图会误判成"bundle 不支持本地化"。
- **2026-09-22｜插件图标是 manifest 声明（`package.json` 顶层 `icon`）而非代码**：官方读取器是 `dsh-app-boot` 的 `readPluginMeta`/`iconOf`（经 dsh-plugin-manager 的 host 半下发给客户端），要求**相对路径**、扩展名限 SVG/PNG/JPEG/WebP、**≤256 KiB**、realpath 解析后仍在包目录内，读成 **base64 data URL**；客户端照旧用 `<img class="packageImage">` 渲染（卡片 36 / 行 30，外层 48/40px 圆角瓦片），**缺省或解码失败回落官方 `PluginArtworkDefault`（行首 `PluginArtworkSubagent`）⇒ 忘配不报错、只是"看着像默认图标"**。**别与官方内置图标混为一谈**（`PluginArtwork*` 按注册 id 硬编码在客户端 `ITEM_ARTWORK` 表里，第三方拿不到）。两个坑：① **必须同时加进 `files`**，否则 tarball 里没有（装完才发现图标没了）；② **`<img>` 里的 SVG 既拿不到 `currentColor` 也拿不到页面主题**（DSH 主题不由 `prefers-color-scheme` 驱动，前端 bundle 里该媒体查询 0 命中）⇒ 颜色只能在 SVG 内定死；画布按官方 36 网格。**官方彩色图标只有两个实验包以文件形式发布**（`dsh-experimental-agent-team-profile`、`-voice-input-bundle`，各一个 `./icon.svg`，**要从页面 `<img>` 的 data URL 解出来看**）。落地色板：主形 `#67C7FE → #3F77D8` 渐变、点缀 `#45D9E7`/`#F2AF63`，**纯填充无描边**。**验证手法：探针断言 `img[src^="data:image"]` 个数 + `data:image/svg+xml;base64` 前缀，再把 data URL 注入预览层放大截图肉眼验收——"配了字段"≠"宿主读到了"。**

- **2026-09-23｜alpha.2 后两个插件 `failed to import`（裸 `.volatile()` 在模块顶层炸）**：`@deepseek-ai/schemastery` 的 `.volatile()` **只有 ≥3.18.3 才有**（3.18.1/3.18.2 没有；已逐版本核对），而 profile 顶层那份由 pnpm hoisting 决定 ⇒ 两个用裸 `.volatile()` 的插件在**模块顶层**抛 `TypeError: …volatile is not a function`，审计只写 `failed to import`（真错误在崩溃日志 `startup.messages`；`fiberState: undefined` = 求值期就炸）。**规则：schema 的官方可选扩展一律经 `markVolatile()` 降级调用（两包各一份 `src/volatile-field.ts` + 单测）——宿主少一个方法不能让整个插件缺席。**
- **2026-09-23｜0.1.7-rc.1 升级（零代码改动）**：版本键三处同步（7 个 `package.json` / `packageExtensions` / 本文件版本行）；rc.1 客户端包 deps 仍被剥空但**现有四条 extension 已够**（重扫 155 个官方包实体裸导入 0 失败），`data-chat-flow`（rc.1 两处渲染，含 `ChatGroupSeat.content`）/ `data-chat-flow-key` / `data-turn-process` 未改名。手法与基线见 lessons-history。
- **2026-09-23｜官方 desktop 下 dsh-input-history 历史缺失 + 控制台 404（两处独立缺陷）**：① **host**：官方 Session 的**存量事件不在 `session/event` 上重放**（seed 不发布），恢复/加载的会话在插件订阅**之后**才进 store ⇒ `ensure()` 先建出空索引，旧实现「索引存在就返回」使 `snapshotEvents()` 冷构建**永不执行**（实测真实 7 条只回 2 条）⇒ **冷构建判据必须是索引的 `built` 标记（`InputIndexStore.resolve`），不能是「索引是否存在」**。② **client**：显示的会话来自列表目录、host 按需加载 ⇒ 竞态期查询 404（**先分清 404 是谁发的**：插件 `session not found` vs 官方 `not found` vs `changes.summary` 业务 404），旧实现只拉一次、失败即永久降级 ⇒ **改退避重试 + 按键节流补拉**。（desktop = Electron，origin `dsh-app://app`，壳把其余请求带 cookie 转发本机 host ⇒ `/api/*` 的 404 只能来自 host）
