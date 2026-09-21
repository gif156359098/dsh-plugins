# Agent 规则（供 AI 助手开发/修改本仓库时遵守）

> 优先级：本文件 > 项目 README。每次改动插件前先通读，尤其「UI 一致性」一节——
> 这是反复犯过的错误（见「教训记录」）。

## 通用

- 本仓库是 DSH 私有插件 monorepo：每个插件双面包（host `src/index.ts` + 浏览器 `src/client/`）。
- 依赖版本对齐运行环境：`@deepseek-ai/*` **0.1.6-alpha.2**（2026-09-17 由 alpha.1 全量升级；
  官方自 0.1.5-rc.2 起客户端 UI 包发布时 dependencies 被整体剥掉（0.1.6-alpha.2 实测仍未修复），
  靠 `pnpm-workspace.yaml` 的 `packageExtensions` 复原——**每次升级都要同步该段的版本键，
  并重扫官方包新增的裸导入**，见教训记录）、cordis 4.0.2、schemastery 3.18.2。
- client 改动 → `pnpm build` 自动热更；host 改动 → 重启 `dsh web`。
- 修改后必须 `pnpm build && pnpm typecheck`；`pnpm test`（vitest）在 DSH 沙箱内会因
  fork/exec EPERM 无法运行，需在普通终端执行，但改动前先用 grep 确认测试不依赖被改符号。
- 包管理器统一 pnpm，仓库为 pnpm workspace（根目录 pnpm-workspace.yaml）：
  **依赖安装只需根目录一次 `pnpm install`**（单一 pnpm-lock.yaml，prepare 自动构建全部插件）；
  根目录聚合命令 `pnpm build` / `pnpm typecheck` / `pnpm test`（自动排除 dsh-desktop-shell，
  其 Tauri 构建单独 `pnpm run build:shell` / `pnpm run dev:shell`）。禁止子目录独立 install、
  禁止提交 package-lock.json 或子目录 pnpm-lock.yaml（dsh-desktop-shell 已于 2026-08 从 npm 迁移）。
- 思考与注释默认使用简体中文，代码与专业名词保留原文。
- **发布状态：插件与桌面壳从未发布 npm，仓库内没有任何 npm 线上发布脚本**（verdaccio/
  registry 模拟的 `publish-local` 已删除，勿引用）；npm 上架计划在插件稳定且 DSH 官方
  出正式稳定版后启动。开发期跨电脑同步用 `pnpm pack:local`（打包插件 + 壳平台包 →
  `dist-tgz/`，git-ignored）+ `pnpm install:local`（从 tarball 安装，同版本强制重装）；
  正式分发用 git 直装（`scripts/publish-git.mjs` → `release/<pkg>` 分支）与 link 直连。
- **废弃插件一律归档到 `packages-archived/`**（`git mv` 保留历史）：官方功能已覆盖或已迁移
  替代方案的插件不再留在 `packages/`——归档目录不纳入 pnpm workspace（根
  install/build/typecheck/test 自动排除，DSH 内测期升级不再被废弃代码卡住）；package.json
  仍保留 `dsh.retired` 标记（`scripts/lib/package-discovery.mjs` 令打包/安装/发布脚本
  自动跳过，显式指定时警告后仍可执行）；归档目录已加入 `.prettierignore` 与 eslint
  ignores。恢复维护：把目录移回 `packages/` + 根 `pnpm install`（归档后应删除
  目录内的 node_modules/lib 等生成物）。

## 开发环境工具（根目录统一）

- 工具：Prettier（`.prettierrc.json`：无分号/单引号/2 空格/printWidth 100/LF）+
  ESLint 9 flat config（`eslint.config.mjs`：@eslint/js + typescript-eslint recommended +
  eslint-config-prettier）+ `.editorconfig` + `.gitattributes`（eol=lf，工作区与仓库统一 LF）
- 根聚合命令：`pnpm lint` / `pnpm lint:fix` / `pnpm format` / `pnpm format:write`；
  编辑器（VS Code）已配置保存时 Prettier 格式化 + ESLint 自动修复，需安装
  `.vscode/extensions.json` 推荐扩展
- 提交前 `pnpm lint && pnpm format` 须通过；全仓库代码已于 2026-08-21 一次性格式化，
  新代码同样受工具约束（docs/ 历史文档与 pnpm-lock.yaml 不在格式化范围）

## 浏览器端自动验证（无头 Chrome + CDP）

**客户端行为一律自己跑断言，不要让用户手动点开页面复现。** 这条已固化为一套入仓库的工装：
`scripts/browser-probe.mjs`（CLI）+ `scripts/lib/browser-probe.mjs`（CDP/Chrome/场景库）+
`scripts/lib/browser-auth.mjs`（认证 cookie 现签）+ `scripts/probes/conversation-window.mjs`
（范例场景：自动续页 + 空闲回收）。它复用与 `verify-dsh-local-patches.mjs` 同一份认证逻辑，
无第三方依赖（Node 内置 fetch/WebSocket）。

### 为什么值得这么做

- **运行时事实只有真实页面能给**：官方槽位是否已被占用、DOM 契约、滚动锚定、console 异常，
  静态读代码全都看不到。本次实测就是靠**页面里的未捕获异常**才发现
  `conversation.session.header.corner` 是已被占用的 single 槽（插件其余功能表面正常）。
- **用户不必当测试机**：一条命令就能拿到"续页前/后 scrollHeight、行数、是否精确贴底"这类硬证据。
- **可回归**：场景脚本入库后，改插件/改补丁都能重跑同一断言。

### 常用命令

```bash
node scripts/browser-probe.mjs --check-auth                        # 自检：能现签认证 cookie（不打印任何密钥）
node scripts/browser-probe.mjs --scenario conversation             # 当前会话视口指标（滚动位置/行数/折叠行/「加载更早」按钮）
node scripts/browser-probe.mjs --scenario plugins-card --bundle dsh-turn-fold   # 打开侧栏「插件」页并断言配置表单
node scripts/browser-probe.mjs --eval "document.title"             # 任意求值（默认先等应用外壳就绪，--no-wait 关闭）
node scripts/browser-probe.mjs --wait "!!document.querySelector('[data-chat-flow-key]')"
node scripts/browser-probe.mjs --poll "document.querySelectorAll('[data-chat-flow-key]').length" --seconds 120 --interval 10
node scripts/browser-probe.mjs --click-text 插件 --wait-text 已安装
node scripts/browser-probe.mjs --script scripts/probes/conversation-window.mjs   # 复杂场景（多步 + 断言）
```

选项：`--origin`（默认 `http://127.0.0.1:3080`）、`--port`（Chrome 调试端口，默认 9333，同端口复用实例）、
`--profile`、`--chrome`/`CHROME_PATH`、`--headful`（默认 `--headless=new`）、`--keep-open`、
`--json`、`--assert-no-errors`（页面出现未捕获异常即退出码 1）、`--quiet`。
`--script` 的脚本以 `default async ({ session, options, waitFor }) => 结果` 形式导出；
未识别的 `--foo-bar 1` 会以 `options.fooBar` 透传给脚本。

### 稳定 DOM 契约（用 data 属性，别用哈希类名）

| 选择器                                                       | 含义                                                             |
| ------------------------------------------------------------ | ---------------------------------------------------------------- |
| `[data-conversation-scroll]`                                 | 会话滚动容器（`scrollTop/clientHeight/scrollHeight` 都在它身上） |
| `[data-chat-flow]`                                           | 会话行容器；其子节点 `[data-chat-flow-key]` 是**会话行**         |
| `[data-turn-process-hidden]`                                 | 被官方折叠隐藏的行                                               |
| `[data-conversation-content]` / `data-content-phase`         | 会话主体与其阶段                                                 |
| `[data-conversation-header-corner]` / `[data-composer-seat]` | header 角落与输入区席位                                          |
| `[data-slot]`                                                | 官方槽位挂载点（每个 slot 一个）                                 |

官方「加载更早」按钮的定位**按结构**：`[data-chat-flow]` 下**不属于任何 `data-chat-flow-key` 行**的
包裹层里的第一个 `button`（按文案定位会随语言失效）。

### 已知限制与对策

- **DSH 没有会话 URL**：实测 shell bundle（`dsh-web-frontend/dist/assets/index-*.js`）里
  `pushState`/`replaceState`/`location.pathname`/`#/` **全部 0 次命中** ⇒ 不能靠
  `--path /session/<id>` 直达某个会话。**探针 profile 首次要手动种一次**：
  `--headful --keep-open` 启动 → 点「选择工作区」→ 选工作区 → 打开一个**有历史**的会话 →
  之后复用同一个 `--profile`（工作区与会话选择保存在客户端状态里，跨启动有效）。
- **新 profile 打开的是"空白新会话"**：`[data-conversation-scroll]` 在、`[data-chat-flow-key]` 为 0。
  场景脚本必须显式判断并给出原因（范例脚本就是这么做的），否则会把"没会话"误判成"功能失效"。
- **页面是异步渲染的**：CLI 默认先等外壳就绪；页面刚导航完就 `document.body.innerText` 会撞 null。
- **场景假设 UI 处于可达状态**：`--scenario plugins-card` 需要插件列表可达（侧栏「插件」按钮
  首次点击有时只是聚焦侧栏，工装会补一次点击）；拿不到目标元素时场景**返回诊断**（例如
  `visibleTitles`）而不是干等超时 —— 看到诊断就先 `--eval` 看页面当前状态，再决定怎么导航。
- **冻结类复现必须用 `--headful`**：原生滚动条只在真实窗口里存在，headless 复现不了
  browser 进程自旋；headless 用于功能断言（DOM/滚动位置/console）。

### 铁律（安全与边界）

- **绝不重启、也绝不结束用户的 `dsh web` 与浏览器**（会中断正在进行的工作）；工装只回收
  **自己 launch** 的那个 Chrome（`--keep-open` 时保留复用，复用来的实例不杀）。
- 清理临时实验服务器/窗口时按**端口查 PID**再结束，不要按进程名批量杀（`chrome.exe` 里有用户的浏览器）。
- **认证 secret 只现签不落字**：任何诊断输出都不得包含 cookie 值（`--check-auth` 只报名字与长度）。
- 探针 profile 放系统临时目录；实验页面/日志放 `/tmp/...`，**都不入库**。
- 服务端与浏览器端是两件事：`verify-dsh-local-patches.mjs` 只证明"服务端发的是补丁后的 bundle"，
  浏览器端行为一律用本节的工装断言 —— 两者互补，都要跑。

## UI 代码风格统一（React）

- **所有插件 client 的 React UI 一律使用 JSX 语法糖，文件扩展名 `.tsx`**；禁止手写
  `jsx()/jsxs()`（`react/jsx-runtime`）或 `createElement()`。构建已配置
  `--jsx=automatic`，JSX 编译产物就是 jsx-runtime 调用，两种写法运行时完全等价，
  但 `@types/react` 18 的 `jsx(type, props: unknown)` 签名会**绕过全部属性类型检查**，
  只有 JSX 语法糖才能暴露真实类型错误（见教训记录：recharts Tooltip content）。
- 判断是否已统一：grep `from ['"]react/jsx-runtime['"]` 与 `\bjsxs?\(\s*[A-Za-z"']`，命中即违规
  （docs/ 下历史计划文档除外，不算代码）。
- **样式一律 CSS Modules（`.module.css`）+ 构建期 lightningcss 编译（官方 dsh-css
  同构：`[hash]_[local]` 哈希类名 + `data-plugin-css` 去重注入 + 类名映射）**；
  禁止再手写 CSS 字符串常量 + `ensureCardStyles()` 式手动注入。全部 6 个插件
  （dsh-turn-status / dsh-at-file / dsh-settings-sync / dsh-mcp-manager /
  dsh-turn-fold / dsh-usage-stats）已于 2026-08-25 完成迁移；注入到**任意
  Document root** 的全局样式（如 dsh-turn-fold 的 fold-bar）走非 module `.css` +
  `cssModules: false` 分支（类名不哈希、仅全局注入），见 `packages-archived/dsh-turn-fold/src/client/fold-bar.css`。

## UI 一致性（最高优先级，反复犯错项）

**所有插件 UI（尤其是「插件」页里的插件配置表单）必须与 DSH 官方 Web UI 风格一致**，
任何新写/重写的表单、弹窗、按钮、徽标都不得自行发明样式。

### 正确做法

0. **插件配置的落点是侧栏「插件」页的 `plugins.bundle.config`（0.1.6-alpha.2 起）**：本仓库每个
   插件本身就是一个组合包（package.json 的 `dsh.bundle.patch` + 在 profile 的
   `dsh.profile.bundles` 里），按**组合包名**注册即可，配置渲染在该组合包页面的「描述与行
   之间」；官方同时提供 `plugins.row.config`（键 `<包名>#<行 id>`，用于组合包内**某一行**的
   配置，该行会多出一个「配置」控件）与 `plugins.item`（list，**官方插件专用**，已被
   ui-settings-plugins 的四个宿主平面配置页占用）。**设置里的「插件」分区只保留只读清单**
   （官方 ui-settings-plugin-inventory）——插件配置不放那里。注册样板：
   `ctx.slots.inject('plugins.bundle.config', () => ctx.slots.register({ name: 'plugins.bundle.config',
key: '<包名>', locale: NS, inject: () => face }, Component))`，并从
   `@deepseek-ai/dsh-client-ui-plugin-manager/client` 做 **type-only import** 拉入
   `SlotMap['plugins.bundle.config']` 声明（不加则注册处编译失败）。
1. 官方样式来源：`@deepseek-ai/dsh-client-ui-settings-plugins`（`node_modules/.pnpm/.../lib/client.js`
   中 `fields.module.css` + `PluginConfigForm.module.css` 的编译产物，以及 `lib/types/client/*.d.ts`）。
   该包运行时只导出类型，组件不可 import，因此做法是**逐字镜像其 CSS**（结构与设计 token 完全一致），
   以 `.module.css` 源码 + 构建期哈希 scoping 承载（见「UI 代码风格统一」样式条目），类名无需插件前缀。
   **0.1.6-alpha.2 起官方已删除 `PluginCard.module.css`**（插件配置页整体改版，见教训记录）：
   配置表单的页脚/主按钮在 `PluginConfigForm.module.css`（**无「放弃修改」按钮**的形态）；
   `fields.module.css` 仍在，但字段分隔线与输入框边框改 `0.5px`（`--dsw-alias-border-l2` /
   `--dsw-alias-border-l4`）、错误色改 `--dsw-alias-state-error-primary`，并新增
   `helpButton`/`help`。**本仓库四个插件的配置表单已全部改为 PluginConfigForm 同构
   （无卡片外壳）**。
2. 已获批准的参考模板（照抄即可，官方同构哈希类名）：
   - **配置表单（0.1.6-alpha.2 起的最新基准）**：`packages/dsh-turn-status/src/client/card.module.css`
     - `StatusCard.tsx`；同款的还有 `dsh-input-history`（`settings-card.module.css` +
       `settings-card.tsx`）、`dsh-usage-stats`（`usage-card.module.css` + `usage-card.tsx`）、
       `dsh-desktop`（非 CSS Modules，走 `official.ts` 的全局 `dsd-*`，见该文件注释）
   - 弹窗类：`dsh-turn-status` 的 `dialog.module.css` + `generate-dialog.tsx`；
     `dsh-mcp-manager` 按组件拆 `mcp-section/mcp-row/mcp-editor/mcp-modal/mcp-test-dialog.module.css`；
     `dsh-usage-stats` 按组件拆 `usage-card/trigger/dashboard/charts.module.css`
     （recharts 第三方类用 `:global(...)` 包裹）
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
   「只有保存才写入；离开页面即丢弃全部暂存编辑」，故模型随组件挂载/卸载生灭，`.save` 的
   disabled 条件是 `!dirty || invalid || saving`。命名空间未就绪时渲染 `unavailable` 文案
   （`<p role="status">`）而不是静默不渲染。**表单不自绘标题/图标/面包屑**——那是页面的职责。
6. **交互原子一律 import 官方 primitives（不再逐字镜像 CSS）**：`@deepseek-ai/dsh-client-ui-primitives`
   的运行时组件可直接用，**第三方插件 bundle 在运行时也能解析它**（2026-09-18 真机验证，console 零报错）：
   `Button`（primary/ghost/outline/toolbar × md36/sm28）、`Input`、`Checkbox`、`Switch`、`Tag`、
   `StateDot`、`Modal`、`Icon*Outline16`；自己的 `.module.css` 只写布局 + 必要的几何对齐。
   五个坑：
   1. **`Input` 的 `className` 落在最外层 wrapper `<span>` 上**（原生 input 在里面）——flex 比例等
      布局写在 wrapper 上；测试里查询也要改成 `.kvKey input`。
   2. **`Input` wrapper 是 `content-box`**：要贴官方字段的 `height:34px` 必须显式
      `box-sizing:border-box`（否则比同屏官方字段高 1px）。错误态边框用 `.inputInvalid.inputInvalid.inputInvalid`
      压过官方 `.wrap:focus-within`（错误优先于聚焦）。**primitives 的 Input 是工具条形态**
      （32px / `bg-layer-1` / 14px），**表单字段要按同屏官方配置表单 `fields.module.css` 基准**
      （34px / `bg-layer-3` / 13px）覆盖几何与底色，否则同一页上下两种输入框高矮不一。
   3. **官方 `Modal` 没有焦点管理**（只有 portal + 遮罩 + Esc + `aria-modal`）：保留自己的焦点包装
      ——打开聚焦对话框、关闭还原焦点、Tab 陷阱用 `boxRef.current.closest('[role="dialog"]')` 拿到
      官方对话框（这样官方自绘的关闭按钮也在陷阱内）、busy 时把 `onClose` 换成 no-op（一处同时禁用
      Esc 与遮罩点击）。样板：`packages/dsh-mcp-manager/src/client/McpEntryModal.tsx`。
   4. **vitest 必须 inline 官方 client-ui 包**：它们自带 `.module.css`，被 externalize 后交给 Node 原生
      ESM 会报 `Unknown file extension ".css"`；`test.server.deps.inline: [/@deepseek-ai\/dsh-client-ui-/]`
      即可（代价：整包测试慢到 ~2 分钟）。
   5. **`StateDot`/`Tag`/`Switch` 不接受任意透传属性**（签名很窄）：别指望 `data-*` 穿透，断言用它们
      自己的 `data-state`/`data-tone`/`role="switch"`；自己的测试标记类直接 `className` 传。
7. **「管理台」型页面（不是配置表单）的形态**：页面已自绘包名/描述，条目只画**操作区标题行**（14px/500
   标题 + 12px secondary 计数 + 右侧主按钮）、行列表（`border-bottom: 0.5px` hairline、padding 12px 2px、
   末行无分隔）、空态与未就绪占位（`<p role="status">`，不静默留白）。行内动作用
   `Button size="sm" variant="ghost"`，危险动作是同款 + 本地 `.danger` 色类（双类名提高特异性）。

### 禁止（旧风格，已废弃）

- `--dsw-alias-border-l1`、`--dsw-alias-bg-card`、`--dsw-alias-accent-solid`、
  `--dsw-alias-badge-bg`、`--dsw-alias-state-*`、`--dsw-font-*` 等旧 token
- 16px/10px 圆角、带边框的 reset 按钮、硬编码 `#e6e6e6`/`#4d6bfe`/`#fff` 等颜色

## 教训记录

- **2026-08（dsh-turn-fold v0.1.1）**：设置卡片 `card-styles.ts` 使用了旧 token
  （`--dsw-alias-border-l1`/16px 圆角/`--dsw-alias-accent-solid` 保存按钮等），与官方
  PluginCard 不一致；此前 dsh-at-file、dsh-turn-status 也曾犯同样错误。已全部改为官方
  PluginCard.module.css + fields.module.css 镜像（`dtfc-` 前缀）。**新卡片一律以
  dsh-turn-status 的 card.module.css 为模板（CSS Modules，见「UI 代码风格统一」），
  禁止再自造样式、禁止回退 card-styles.ts 字符串写法。**
- **2026-08（dsh-usage-stats / dsh-desktop）**：dsh-usage-stats 的 client UI 全部手写
  `jsx/jsxs`（charts/usage-card/trigger/dashboard 及 3 个测试文件），dsh-desktop 的
  client 入口 `index.ts` 手写 `createElement`（因 .ts 扩展名无 JSX）。手写 `jsx()`
  的 `props: unknown` 签名绕过了类型检查，掩盖了 recharts `Tooltip` `content`
  类型不匹配，改 JSX 语法糖后 typecheck 才暴露。已全部统一为 `.tsx` + JSX 语法糖。
  **新插件/新 UI 一律写 `.tsx` + JSX，禁止手写 jsx/jsxs/createElement。**
- **2026-08（dsh-desktop-shell）**：Tauri shell 项目创建时沿用了脚手架默认的 npm
  （package-lock.json + 平铺 node_modules），与其余插件的 pnpm 不一致。已迁移为 pnpm
  （删除 package-lock.json/node_modules 重装，package.json、README、脚本命令同步），
  **新目录/新项目一律 pnpm，禁止再引入 npm 锁文件。**
- **2026-08（仓库 pnpm workspace 化）**：此前 7 个目录各自独立安装（每个目录一份
  pnpm-lock.yaml + node_modules），拉取/更新后需逐个安装。已收敛为根目录 pnpm workspace
  （pnpm-workspace.yaml + 单一 lockfile + 聚合 build/typecheck/test 脚本），各插件目录的
  install:pnpm 脚本删除。**新插件放 `packages/`（`packages/*` 自动纳入 workspace），禁止在根目录新建 `dsh-*` 目录、禁止子目录独立安装/建锁文件。**
- **2026-08（pnpm workspace 构建回归）**：workspace 化后 prepare/构建报
  `Cannot locate the esbuild binary package`——pnpm 虚拟存储 node_modules/.pnpm 在
  **workspace 根**而非各插件目录内，build.mjs 的 fallback 只扫自身目录的 .pnpm。
  已修复：findPnpmRoot() 从插件目录向上查找虚拟存储 + 按 esbuild 主包实际版本
  精确匹配二进制。**改依赖布局/目录结构时注意构建脚本对 .pnpm 位置的假设。**
- **2026-08-25（仓库 packages/ 化）**：9 个 `dsh-*` 目录由根目录平铺收拢到
  `packages/`（回归官方 deepseek-ai/deepseek-harness 布局，见
  docs/superpowers/specs/2026-08-25-packages-layout-design.md）。git 直装发布脚本
  publish-git.mjs 的包发现统一扫 `packages/` 子目录（同批的 publish-local 模拟发布
  脚本已删除，本地 tarball 流程重做为 pack-local / install-local，见「通用」节发布
  状态）；eslint 的 `dsh-desktop-shell/ui/**` 路径同步加前缀。**新插件一律放
  `packages/`，禁止在根目录新建 `dsh-*` 目录；改目录布局时必须同步检查脚本的包发现
  逻辑。**
- **2026-08-25（本地打包/安装流程重建）**：清理 npm 发布残留时误删了开发期仍在用的
  本地打包/安装能力（publish-local 的 `--pack-only` 路线 + install-local）——用户经常
  在家/公司两台电脑间同步开发版本，必须重建。已重做为 `scripts/pack-local.mjs`
  （打包插件 + 壳平台包 → `dist-tgz/`）与 `scripts/install-local.mjs`（tarball 安装 +
  壳 overrides + 同版本强制重装），根命令 `pnpm pack:local` / `pnpm install:local`。
  **打包/安装是开发工具，线上发布是发布工具——删除脚本前先确认其能力是否仍被工作流
  使用，两者分开对待。**
- **2026-08-26（dsh-desktop-shell 最小化视口同步 → DSH Web 侧边栏折叠）**：Windows
  最小化时客户区收缩为任务栏残留尺寸（实测 144×20），tao 仍发 `Resized`；壳
  `lib.rs` 的 Resized 处理器无条件把 content webview `set_bounds` 成客户区尺寸 →
  页面视口被迫 144×20（>0）→ DSH Web AppFrame 的 ResizeObserver（`width>0` 即更新
  viewport）→ 低于 SIDEBAR_AUTO_COLLAPSE=1024 断点 → 侧边栏自动折叠，恢复时再展开
  （浏览器最小化时布局视口不变，故只有壳内出现）。已修复：Resized 处理器跳过
  `is_minimized()` 状态。**窗口事件处理必须区分"用户真实 resize"与"最小化/隐藏等
  系统状态变更的伪 resize"；WebView2 视口被宿主 set_bounds 同步时无浏览器那种布局
  视口保护，页面响应式断点会被触发。**
- **2026-08-26（packages/ 化后 tauri 构建缓存残留旧路径）**：cargo 把 build script
  输出（含 tauri 权限文件路径，`tauri-*-permission-files`）缓存在
  `target/*/build/tauri-*` + `.fingerprint/`；tauri crate 的 build.rs 在 Windows 桌面
  构建无 rerun-if-changed，仓库根目录平铺迁移到 `packages/` 后缓存里的旧路径
  （无 `packages\`）仍在生效，导致 tauri-build 报 `failed to read plugin permissions
... app_hide.toml`（debug/release 均失败）。修复：删除 target 下全部 `tauri-*`
  的 `build/` 与 `.fingerprint/` 缓存强制重跑。_*改目录布局后 cargo 构建报"找不到
  旧路径下的文件"时，优先怀疑 build script 陈旧缓存，清 tauri-* 缓存即可，不要
  怀疑文件系统/沙箱。_*
- **2026-08-26（dsh-desktop-shell 改图标后 exe 内嵌图标不更新）**：tauri-build 的
  build script 未声明 rerun-if-changed 覆盖 `icons/*`，改 `source.svg`/`icon.ico` 后
  cargo 复用缓存的 `resource.rc`/`resource.lib`（现场证据：resource.rc mtime 早于
  icon.ico，`ExtractAssociatedIcon` 显示旧图标），exe 内嵌图标不变 → Windows 任务栏/
  文件资源管理器显示旧图标（托盘图标同样来自嵌入资源，一并陈旧）。修复：build.rs
  显式 `println!("cargo:rerun-if-changed=icons/icon.ico")`（含 source.svg）+ 删除
  target 下 `dsh-desktop-shell-*` 的 `build/` 与 `.fingerprint/` 缓存强制重跑。
  **"图标改了很多次但任务栏没变化"时先查 exe 内嵌图标（ExtractAssociatedIcon 像素
  分析）而不是怀疑图标设计；构建产物验证要查嵌入资源本身，不能只看文件 mtime。**
- **2026-08-28（dsh-desktop-shell 新增 tauri 命令漏登记 ACL）**：新增
  `splash_wallpaper` 命令后前端 invoke 永远失败（封面壁纸不显示，被 `.catch`
  静默吞掉）——根因是 **tauri v2 自定义命令有两处登记，漏一处都不通**：①
  `build.rs` 的 `AppManifest::new().commands(&[...])` 列表（决定
  `permissions/autogenerated/<cmd>.toml` 权限生成与 acl-manifests 嵌入）；
  ② `capabilities/default.json` 的 permissions 引用（决定运行时放行，否则
  `not allowed on window/webview/URL`）。排查特征：新命令 + 前端 invoke 静默失败 +
  `permissions/autogenerated/` 无对应 toml。**新增 `#[tauri::command]` 必须同步改
  build.rs commands 列表与 capabilities 引用，缺一即前端调用被 ACL 拒绝（release
  构建不报错，因为权限文件是构建期生成的、引用缺失才报错）。**
- **2026-08-28（dsh-desktop-shell 封面期交互污染窗口记忆状态）**：启动封面期
  （640×400 小窗）用户拖动/缩放/点击标题栏后，就绪切换主窗口时不再还原上次
  尺寸——根因：窗口状态持续落盘（Resized/Moved 节流 + CloseRequested 补写）不
  区分窗口阶段，封面期交互把封面小窗状态覆盖写进 `window-state.json`，冲掉上次
  退出记忆。**修复：ShellState 增加 `window_state_applied` 标记，仅在
  `restore_window_state` 应用窗口状态后放行落盘。** 第一版守卫用
  `current_state.is_none()` 判断"封面期"**是错的**——启动流程一开始就 push
  `loading` 状态，current_state 在封面期已非 None，守卫形同虚设（实测拖动仍污染
  状态文件）。**判断"窗口处于启动过渡期"不能依赖 current_state/phase，要用专门的
  生命周期标记；改完必须实测复现场景（本 bug 实测脚本：封面保持模式 + MoveWindow
  拖动 + 断言 window-state.json 内容与 mtime 不变），不能只靠代码审查。**
- **2026-08-28（dsh-desktop-shell 封面期拖拽中切换，窗口恢复被 move loop 覆盖）**：
  封面期用户按住标题栏拖动窗口（Windows move loop：WM_ENTERSIZEMOVE…EXITSIZEMOVE）
  期间端口就绪，`restore_window_state` 同步执行 maximize/set_size/set_position 会被
  拖动循环覆盖或**部分生效**——实测现场：日志"已恢复最大化"但窗口停在封面小尺寸
  （`is_maximized=true` 而矩形仍 656×408），主内容挤在错误视口（滚动条、悬浮标题栏
  不可见），手动最小化再还原（SW_RESTORE 强制系统重新应用 placement）才恢复；且
  restore 开头就置位 `window_state_applied` 导致拖动/切换期间的 Moved/Resized 把
  封面小窗状态写进 window-state.json（污染升级）。**修复：恢复移到后台线程——
  Windows 用 `GetAsyncKeyState(VK_LBUTTON)` 检测左键按下（拖动中）先等待松手，
  move loop 期间不应用；松手后应用并校验实际状态与目标一致（位置/尺寸 ±2px；
  maximized 还需 outer 尺寸≈工作区 ±32px——"状态对、矩形错"的残留必须判为未生效
  继续重试；apply 前若已最大化先 unmaximize+maximize 强制重建 placement），不符
  则重试（30s 超时兜底）；校验确认后才置位 window_state_applied 并推送 ready
  （主内容首次出现时窗口必是目标尺寸）。** 实测复现/验证脚本要点：launcher.json
  `server.command` 临时指向延迟 6s 监听 3199 的 node 脚本制造"拖动中就绪"时序 +
  模拟鼠标真实按下移动（**注入式标题栏拖拽条不是全宽顶部：left=280px、right=112px、
  高 15px，y 取 top+8 才落在拖拽区**）；每次实验后须连壳 spawn 的 node 子进程一起
  清理（Stop-Process 强杀壳不杀子树，残留监听器会让端口"立即就绪"污染下一轮实验）。
- **2026-08-31（dsh 0.1.2-alpha.2 两处插件适配坑）**：
  1. **settings service 必须 ctx.inject 动态注入**：0.1.2 起 dsh-settings 改为
     Service 提供（SettingsProvider 需先加载文档并 publish 才可注入），cordis 4.0.2
     下插件 apply 里直接 `ctx.settings`（未声明 inject）在 settings 可用前执行即抛
     `cannot get property "settings" without inject`（实测并行加载时序下 6/8 插件
     稳定崩溃，剩余 2 个仅因时序侥幸通过）。官方模式（dsh-llm-deepseek 等）：
     `ctx.inject(['settings'], (settingsCtx) => settingsCtx.settings.installSection(ctx, NS, ...))`
     ——回调延迟到 service 可用后执行、与加载时序无关，service 缺席时仅无设置卡片、
     其余功能照常。**访问任何异步 service 一律用 ctx.inject，禁止 apply 内直接
     ctx.<service> 访问（同一注入检查适用 connection/sessions 等）。**
  2. **dsh web 浏览器 token 认证（壳 401 根因）**：0.1.2 起 dsh web 强制认证——
     启动在 stdout 打印 `dsh web: <url>?token=<t>`（launchToken 进程级随机、重启
     变化），浏览器必须经该 URL 换取 authority 绑定签名 cookie（有效期 1 天，
     secret 持久化于 credentials，跨重启有效）；无 token 且无有效 cookie 的访问
     一律 401。**自动化客户端（壳 webview）不能导航裸 `http://127.0.0.1:<port>`**：
     壳必须捕获服务 stdout 解析认证 URL（server.rs spawn_server 的 stdout 读线程 +
     parse_launch_url）；同进程插件可经 `connection` service 的
     `authenticatedUrl(baseUrl)` 拿带 token URL（dsh-desktop 用它写
     launcher.json 的 server.url，壳"复用已有服务"分支导航同一地址）。排查特征：
     壳/浏览器页面出现 "dsh web authentication required; reopen the URL printed
     by dsh web"（dsh-client-connection 的 401 文案）。
- **2026-09-01（dsh 0.1.2-alpha.4 适配——一次小扫描，一次真破坏）**：alpha.2 → alpha.4
  对插件 API 的破坏面很小，全仓库只有两处需要改代码：
  1. **`Session.events` 已移除**（dsh-session）——被按需读取 API 取代：
     `seq`（getter，下一个事件序号 = 日志长度）、`eventAt(seq)`（单事件）、
     `snapshotEvents(from?, to?)`（不可变数组快照，全量读取语义等价旧 `events`）、
     `ownEvents()`/`isOwnSeq()`（fork 继承分割）。dsh-memsearch 的
     `capture.ts` 直接用 `session.events` 会**运行时 TypeError**（类型层因 duck-typing
     不报错，重灾区）。修复：duck-typed `SessionLike` 改为
     `snapshotEvents(): readonly SessionEventLike[]`。
  2. **`SessionSeq` / `SessionLogOffset` 强类型区分**：`SessionEvent.seq` 从 `number`
     变为 `BrandedNumber<'SessionSeq'>`，`Session` 的 `seq` getter /
     `snapshotEvents` 边界 / `ProjectionDefinition.init` 第二参数都是
     `SessionLogOffset`。**读取兼容（branded 可赋给 number），但测试里构造
     SessionEvent mock 字面量必须 `SessionSeq(n)` 包装**（dsh-usage-stats 的
     recorder.test.ts 即中招，typecheck 报 `Type 'number' is not assignable to type
'SessionSeq'`）。
     其余面（dsh-agent pre-step/PreStepDecision、dsh-skill SkillRegistry、
     dsh-llm createUserMessage/GenerateOptions、dsh-settings installSection、
     dsh-home-paths resolveDshHome、全部 client 包导出）经 tag 级 .d.ts 对比无变化；
     alpha.3 移除 SQLite 持久化后端后 `ctx.sessionPersistence` service 仍在
     （JSONL 后端为默认，`locate(header)` 保留，memsearch 的 duck-typing 路径无感）。
     **升级流程：10 个插件 package.json 统一版本号 → 根 `pnpm install` →
     `pnpm typecheck`（品牌类型变化只有编译器能抓全）+ `pnpm build`。**

- **2026-09-10（dsh 0.1.5-alpha.2 上线右侧栏后，壳的窗口按钮避让静默失效）**：官方新增
  右侧栏（`@deepseek-ai/dsh-client-ui-sidebar-right`）后，"分栏 / 全屏 / 收起"三控件被
  渲染在面板 tab 条最右端（dockkit 的 chrome 席位），与桌面壳的窗口按钮块
  （`titlebar-inject.js` 的 `#dsh-titlebar .dsh-tb-btns`，右上 124×40）直接堆叠。
  **关键：现有避让不是"漏做"，而是判据天然归零**——`applyTopBarPad` 用
  `gap = 视口宽 - 会话 header 右缘`、`pad = max(0, 140 - gap)`；右侧栏一展开，会话
  header 右缘离视口右缘就有了一整个右栏的间隙 → `pad = 0`（对 header 而言这是**正确**
  判断），但右上角的主人已经换成右栏 tab 条，壳不知道右栏存在。**避让逻辑只认一个容器
  时，官方 UI 任何"右上角主人轮换"都会静默失效，且失效形态是没有报错的 pad=0。**
  修复（`packages/dsh-desktop-shell/ui/titlebar-inject.js`）：新增 `applyStripChromePad`，
  对 `[data-dockkit-strip-chrome]` 加 `margin-right`——即"给它右侧预留位置"而非改内边距。
  dockkit 暴露的是**稳定 data 属性**（`data-dockkit-strip` / `-strip-tabs` /
  `-strip-fill` / `-strip-chrome` / `-pane` / `-split-button`），与 CSS Modules 哈希
  类名无关；**不要动 strip / strip-tabs / strip-fill 的 padding**：dockkit 以这三者的
  `getBoundingClientRect().width` 与 `columnGap` 做分栏与省略计算，动 padding 会污染其
  读数。量公式与 header 同构（gap 大则不避让），于是浮动面板、分栏后左下格、收起动画
  滑出视口的 chrome 都自动不触发；**面板开合/形态切换只改属性
  （`data-sidebar-right-open` / `data-sidebar-right-panel`）不改 childList**，body 的
  MutationObserver 必须加 `attributeFilter`，否则展开后永远不重算。
  **验证手段**：壳的 `ui/titlebar-inject.js` 是 `include_str!` 编译进二进制的，改完
  **必须重编译壳**（`pnpm run dev:shell` / `pnpm run build:shell:win`）才生效；壳无测试设施，
  用 jsdom + stub `getBoundingClientRect`/`clientWidth` 的临时脚本验证"选中哪个候选 +
  避让量公式"（临时脚本不要提交）。**教训：窗口按钮避让要按"谁此刻占用右上角"选目标；
  新官方 UI 出现右上角控件时，先去官方前端 bundle 里找它暴露的 `data-*` 契约
  （`node_modules/@deepseek-ai/dsh-web-frontend/dist/assets/index-*.js` 含 dockkit 全
  部契约），不要靠猜哈希类名。**

- **2026-09-10（右侧栏展开后会话 header 的右侧动作组跑到面板中间）**：右侧栏一展开，会话
  header 右端的「文件夹下拉 / …」被推到面板中部（用户红框现场实测：会话面板 267..1857，
  动作组落在 x≈1020，本该贴 1857）。根因是 `applyTopBarPad` 的避让量**符号写反**——
  `pad = Math.max(0, TOP_BAR_PAD + gap + 10)`，而避让量应随间隙**递减**（`gap` 越大
  说明 header 右缘离窗口按钮越远，越不该避让）。右侧栏上线前 `gap`（= 视口宽 − header
  右缘）恒为 0，加减两种写法等价（都是 150），所以 2026-08-31 重做以来一直隐身；右栏展开后
  gap = 右栏宽（实测 690）→ 避让量算成 840，正好把动作组推回面板中部。**签名级证据**：
  同文件 `applyStripChromePad` 与第 74 行注释（"避让宽度 = 按钮块宽 + 边距 **−** header
  右缘到视口右缘的间隙"）写的都是减号，只有这一行是加号。修复即 `TOP_BAR_PAD + 10 - gap`。
  **教训：`max(0, 常量 ± gap)` 形式的避让公式，先问"gap 变大该多避让还是少避让"，再对照
  同文件姊妹实现——写反时它在 gap 最大的场景（右栏展开、分栏）最离谱，在常态（gap=0）完全
  隐身，肉眼回归根本看不见。验证手段沿用本文件既有做法：node:vm 装载真实
  `ui/titlebar-inject.js` + 桩 `getBoundingClientRect`/`clientWidth` 跑三例
  （gap=0 → 150 / gap=690 → 0 / gap=100 → 50），修前 2 例失败、修后全绿。**
  **同一处的第二个坑（同日用户复查发现）**：符号修好后 `pad` 第一次真正取到 0，动作组
  却仍不对——贴死了面板右缘（浏览器里「…」距面板右缘 28px，壳里 0px），3 个点按钮的
  hover 背景与右侧点击区被右侧栏左边缘裁掉。根因是这行**把"无需避让"也写成了内联样式**
  （`paddingRight = '0px'`）——`0px` 不是"不改"，它照样覆盖 header 自身的 CSS
  `padding-right`（实测 28px）。此前 gap 恒为 0 之外的场景 pad 永远 > 0，所以这个"写 0"
  一直没被触发。修复：`pad > 0` 才写，否则**清空**内联值（`paddingRight = ''`）让 header
  自身的 CSS 生效——与 `applyStripChromePad` 的 `if (pad > 0)` 守卫同构。
  **教训：用内联样式表达"我不管了"必须用空串删除，`0px`/`0` 是有效声明而非 no-op；
  凡是"施加覆盖"的函数，都要单独覆盖"取消覆盖"这条路径，并测跨轮次切换
  （收起→展开→半开→再展开）。**
  **另注：重编译壳的根命令是 `pnpm run build:shell:win`（不是 `build:shell`）。**

- **2026-09-10（pnpm 12 写回 lockfile 错位 → ERR_PNPM_RESOLUTION_SHAPE_MISMATCH，本地
  tarball 安装全挂）**：`pnpm install:local` 报 `ERR_PNPM_RESOLUTION_SHAPE_MISMATCH`
  （`@deepseek-ai/cosmokit@1.8.3` "a registry-style dependency path is backed by a
  non-registry resolution"），此后 profile 装不动任何包。根因**不是** install-local 把哪个
  条目的行写错了（此前误判为 alignShellIntegrity 的定位 bug 并"修好"过一次），而是
  **pnpm 12.3.4 自己**：lockfile 里只要有一批 `file:` 本地 tarball 条目需要「重新解析」，
  pnpm 写回 lockfile 时就会错位——把新解析条目的内容写进**别的条目的行区间**（实测现场：
  cosmokit 的条目被壳包条目整体覆盖，resolution 变成 `{integrity: <壳 SHA>, tarball:
file:…壳.tgz}`、version/cpu/os 也变成壳包的，壳包自己的条目消失）。隔离目录（复制 profile
  三件套 + tarball 到 %TEMP%）逐个复现：**删条目 integrity → `pnpm add` 失败；把 integrity
  对齐成磁盘新 SHA → `pnpm add` / `pnpm install` / `--frozen-lockfile` 全失败；保留旧
  integrity → 不报错但 pnpm 直接复用 store 里的旧内容（插件内容不更新）**。修复：
  install-local 改为**整条摘除**（`detachStagedTarballs`）——安装前把 lockfile 中 importers
  段指向 dist-tgz 的依赖引用、packages / snapshots 段对应条目全部删掉；pnpm 视其为待解析的
  新依赖并走完整解析路径（内容取磁盘最新 tarball、integrity 正确、registry 条目原样保留、
  无版本漂移）。实测：`pnpm install:local` 7 包全绿；把重打包后内容变化的 tarball 换进
  dist-tgz 再装，profile 内文件确实更新（marker 验证），换回原 tarball 再装即回滚，8/8 包与
  tarball 逐字节一致。**教训：pnpm 的 lockfile 是它自己管理的产物，禁止用文本正则去改它的
  integrity 字段来绕校验（删掉、改成新值、留着不动都会踩坑：要么失败、要么静默不更新）；
  要强制重装就整条摘除让它重新解析。另外脚本装了自愈兜底（`repairBrokenLockfile`）：检测到
  「registry 风格 key + `tarball: file:` resolution」的条目即判定 lockfile 已被写坏，备份为
  `pnpm-lock.yaml.corrupt-<时间戳>` 后整份删除重建（实测：损坏 lockfile → `pnpm install` 报
  ERR_PNPM_RESOLUTION_SHAPE_MISMATCH；自愈后同一目录安装成功）。排查同类问题先做隔离复现
  （复制 profile 三件套到临时目录），不要直接拿真实 profile 试。**

- **2026-09-11（dsh-desktop 通知重复：把「回合结束」当成「任务完成」）**：用户在最后一项
  todo 完成后派多个子代理核验，结果收到多条「任务完成」。根因不在通知去重，而在**判定
  依据**：DSH 里每个后台 continuable 子代理结算都会给父会话投 `subagent-settled` 消息并
  唤醒一个新回合（`dsh-agent` continuation-activation），父会话 `running` 于是反复
  真→假 N 次；旧实现（`src/client/bridge.ts`，已删除）用「`running` 下降沿 + todo 是否全
  completed」推断完成，而 todo 早在派发核验前就写完了 → N 个子代理 = N 条通知（实测会话：
  30 子代理 / 47 回合 / 最后写入 todo 之后仍有 5 个回合）。**修复：改用官方信号做静默判定
  ——运行中的子代理后代（沿 parentId 链聚合，语义照抄官方 `indexSubagentDescendants`）+
  `jobsBySession` 未结束 job + inbox 投影排队 + `goal.phase==='active'` 都算「还在干活」，
  并把「任务完成的纪元」锚定到官方 `api-session/activity`（host 仅对真人 user 消息发），
  发出一次即关闭；纯机器回流不再产生第二条通知。** 同批修掉的第二个缺陷：**0.1.5 起客户端
  会话行已无 `pendingInteraction`**（迁到 `ctx.uiSession.pendingInteractions`），插件的
  手写结构面让「权限申请 / 提问」通知静默失效、完成守卫恒真——**凡消费官方客户端结构的插件
  一律用官方类型 type-only import（`@deepseek-ai/dsh-api-session-controller/client` 等）做
  编译期校验**；本次只改 `dsh-desktop` 的 devDeps 到 0.1.5-rc.2（含 3 个纯类型包）后，
  typecheck 立刻抓出 `binding(id)` 需要品牌类型 `SessionId`、投影键不在官方窄面等 6 处漂移。
  `remote`（api-gateway 转发事件）与 `uiSession` 用 `ctx.inject` 动态注入而非塞进硬
  `inject` 数组——服务缺席时通知降级（改由本地 idle→running 边沿开纪元），其余功能照常。

- **2026-09-11（全仓库升级 0.1.5-rc.2 的两个坑：混版品牌类型 + 官方包 dependencies 缺失）**：
  把插件的 `@deepseek-ai/*` 从 0.1.5-alpha.1 升到运行时的 0.1.5-rc.2 时踩到两件事。
  ① **只升一个包会炸**：仅给 dsh-desktop 升 rc.2 时，pnpm 把其他插件里 `^0.1.5-alpha.1`
  形态的 peer 也解析到 rc.2（同 minor.patch 的预发布版本互相满足），于是 `dsh-session`
  在仓库里出现两个副本、`SessionId` 品牌类型互不兼容（dsh-input-history 当场 4 处 TS2345
  - `Invalid module name in augmentation`）。**要升就整仓库升**：`packages/*/package.json`
    全量替换后一次根 `pnpm install`，随后 `pnpm typecheck` 立刻恢复全绿。
    ② **rc.2 的客户端 UI 包发布时 dependencies 被整体剥掉**（官方打包回归）：
    `dsh-client-ui-primitives` 在 alpha.1 声明了 19 个依赖（anser / clsx / katex / shiki /
    micromark 全家），rc.2 一个都没有，但 `lib/index.js` 照旧 `import "anser"` →
    vitest/Vite 报 `Failed to resolve import "anser" from .../dsh-client-ui-primitives/lib/index.js`；
    同批 `dsh-client-ui-settings-plugins` / `-input-trigger`（clsx）、`-renderer`
    （use-sync-external-store）、`-conversation`（clsx + lexical 栈）同样缺失。修复：
    `pnpm-workspace.yaml` 新增 `packageExtensions` 按 alpha.1 的声明复原这些依赖
    （只影响本地开发/测试解析；插件构建把 `@deepseek-ai/*` 视为外部依赖，运行时由官方前端
    提供，不受影响），官方修复发布后删除该段。**排查特征：升版后 vitest 报
    "Failed to resolve import <裸包名> from …/@deepseek-ai/<pkg>/lib/index.js" 时，
    先 `npm view <pkg>@<ver> dependencies` 与上一版对比，不要怀疑自己的 vitest 配置。**
    ③ **根 `pnpm test` 并行跑 10 个包时偶发假失败**（本机资源竞争：dsh-desktop 的
    shortcut 用例超时、个别包整包 Failed），串行 `pnpm -r --workspace-concurrency=1
--filter=!@gif156359098/dsh-desktop-shell test` 全绿（实测 8 包 992 用例）。
    **判定测试失败前先串行复跑，别据并行输出下结论。**

- **2026-09-12（dsh-desktop 通知回归：异步注入的结果被同步求值）**：9-11 那次重构把「待用户
  交互」信号源从**同步可读的会话列表行字段**（`summary.pendingInteraction`）换成**异步注入的
  `ctx.uiSession.pendingInteractions`**，却仍在 apply 里同步读取注入结果——
  `ctx.inject(['uiSession'], (c) => { pendingFace = c.uiSession.pendingInteractions })` 的下一行
  就是 `pending: pendingFace ?? 空快照`。**cordis 的 `inject()` 本体就是
  `this.plugin({ inject, apply })`（lib/index.js:1599）：注册一个带依赖的 fiber，依赖已就绪才
  同步跑 apply，否则挂起**（Fiber 构造器 `_refresh()` → `_setEpoch()` → `_reload()`）。
  实测（无头 Chrome + CDP 抓页面 console，dsh 0.1.5-rc.2）：`A before inject t=…767` →
  `D before createNotifyBridge remote=false pending=false t=…767` →
  `B remote inject fired t=…771` → `C uiSession inject fired t=…773`，**服务比 apply 晚 4~6ms**。
  于是空快照永久生效 →「权限申请 / AI 提问」通知静默失效（task-done 走 running/completed 另有
  路径，故未暴露）；同一处的 `remote` 三目也被冻结成 undefined → `hasActivitySource` 恒 false、
  纪元退回本地边沿 → **9-11 想修的「重复任务完成」其实并未生效**。
  **修复：把桥的创建移进注入回调内部** —— `ctx.inject(['remote','uiSession'], (injected) => {
const bridge = createNotifyBridge({ remote: {on: (e,h) => injected.remote.$on(e,h)}, pending:
injected.uiSession.pendingInteractions, ... }); ctx.effect(() => bridge.start(), '…') })`：
  回调内取到的服务必然就绪；服务永久缺席时通知不可用，但设置卡片/首启弹窗/沉浸联动照常
  （与官方 `ui-approval` 的 `inject = ['sessions','remote','uiSession','slots','locale']` 同义）。
  **教训：`x ?? 兜底` 与三目都在「写这一行」的时刻求值；当 x 来自 `ctx.inject` 回调、订阅回调
  或 Promise 时，它等于把「将来」永久冻结成「现在」。要消费延迟到达的值，就在回调**内部**用它，
  或包成惰性函数 / 稳定代理。** 回归钉子 `test/notify-arm.test.ts`：真实 `apply` + 记录式假
  ctx，断言 **apply 期间不得注册通知桥 effect**（旧代码必失败、新代码通过）。
  **另注（重要，影响所有客户端改动）：本仓库运行中的 DSH，其 profile 装的是
  `dist-tgz/*.tgz` 快照，不是仓库源码目录** —— 改客户端代码后仅 `pnpm build` 对运行中的 DSH
  **无效**，需 `pnpm pack:local && pnpm install:local`；临时验证可把构建产物拷进
  `$DSH_HOME/profiles/web/node_modules/<pkg>/lib/`，但**文件是硬链接（NTFS），必须先删再拷**，
  否则会连带改写 pnpm store 里的副本。客户端 bundle 由 `dsh web` **按请求就读**，换文件后刷新
  页面即生效，**无需重启**（宿主侧改动才需要重启）。

- **2026-09-15（dsh 迁到 pnpm 全局后 `pnpm install:local` 报「'dsh' 不是内部或外部命令」）**：
  用户把 dsh 从 npm 全局改成 pnpm 全局安装后，本地安装脚本失效：cmd 报
  `'dsh' is not recognized as an internal or external command`，脚本报
  `install-local: xxx.tgz 安装失败（dsh plugin add 退出码 1）`。根因既不是 pnpm 也不是
  profile：`scripts/install-local.mjs` 用 `spawnSync('dsh', …, { shell: true })` **裸依赖
  PATH 解析**，而 dsh 的 bin 目录随安装方式变了——npm 全局在 `%APPDATA%\npm`（早已存在于
  PATH，所以这个假设从不暴露），pnpm 全局在 `%LOCALAPPDATA%\pnpm\bin`（随 pnpm 安装才
  出现的**新**目录；迁移当时的终端用的是启动快照里的 PATH，不含它）。实测复现/验证：从
  PATH 去掉该目录 → 复现同样的报错；修复后同一 PATH 下 7 包全装。修复：新增
  `resolveDshInvocation` 多路解析——① `DSH_BIN` 环境变量 → ② PATH 扫描（Windows 只认
  `.cmd/.exe/.bat`，`.ps1` 与无扩展名 sh 脚本 cmd 执行不了）→ ③ pnpm 全局 bin 目录
  （`pnpm bin -g` 结果 **+ pnpm 默认位置**）→ ④ npm/pnpm 全局安装里的
  `@deepseek-ai/dsh/lib/bin.js`（命中则 `node <bin.js>` 直调）；②命中时行为与改动前
  完全一致。**附带发现：pnpm 12 在全局 bin 目录不在 PATH 时连 `pnpm bin -g` 都拒绝执行
  （`ERR_PNPM_GLOBAL_BIN_DIR_NOT_IN_PATH`，"Run pnpm setup to update your shell
  configuration"）——最需要兜底的场景恰好是这条探测罢工的场景，所以 ③ 必须自带 pnpm
  默认位置。** 教训：**「命令名 + PATH」是对被调工具的隐式假设；该工具的安装方式一变
  （npm 全局 ↔ pnpm 全局、换包管理器、换机器），假设就静默失效，而这时的报错只会说
  "命令不存在"，看上去与被改的脚本毫无关系。跨机器/跨包管理器复用的开发脚本必须显式
  解析目标可执行文件（已知安装位置兜底 + 环境变量覆盖），并打印实际用的是哪一条。**
  回归钉子 `scripts/install-local.test.mjs` 的 `resolveDshInvocation` 9 条用例（PATH 命中 /
  惰性探测不误触发 / pnpm 默认 bin / npm 全局 / pnpm 全局槽 / DSH_BIN 两种形态 / 全空返 null）。

  **同日扩修（同一类假设的另外三处）**：① **profile 位置**原来硬编码 `homedir()/.dsh`，
  与 dsh 的 `$DSH_HOME`（默认 `~/.dsh`）不一致——home 换位置时脚本会去清理**旧的**
  profile，而 `dsh plugin add` 装进**新的**，**且不报错**（lockfile 没清就又掉回 pnpm
  写回错位的坑，overrides 写错地方则壳包装不上）。实测 `DSH_HOME=/tmp/probe dsh plugin
--profile web ls` → `initialized profile web at /tmp/probe\profiles\web`。修复：
  `resolveDshHome` 逐字对齐官方 `@deepseek-ai/dsh-home-paths`（trim 后非空才用但取值
  用原值、`~` 展开、`resolve()` 绝对化），每次运行打印 `[profile] …`。② **全局位置
  白名单**除 npm/pnpm 外补 bun（`~/.bun/install/global`）与 yarn classic，并支持
  `npm prefix -g` 探测自定义 prefix；volta 这类不是「根 + node_modules」布局的仍靠 PATH /
  `DSH_BIN`。③ **全新 `$DSH_HOME` 下 profile 未初始化**时脚本原来会撞 ENOENT（往不存在的
  目录写 pnpm-workspace.yaml）——现在先让 dsh 自己初始化（`dsh plugin ls` 触发官方
  `initProfile`）再写 overrides；顺序不能反（反了要么 ENOENT，要么被初始化覆盖）。
  端到端验证：`DSH_HOME=/tmp/dshhome-e2e` 真装 1 包成功、真 profile 的
  package.json mtime 未变（未被误动）；三条解析链（PATH / pnpm-global-bin / pnpm 默认
  位置兜底）与 `resolveDshHome` 5 条 + bun / extraPackageRoots 用例全绿。

- **2026-09-15（dsh 0.1.6-alpha.1 升级：packageExtensions 要同时跟版本号与新增裸导入）**：
  rc.2 → 0.1.6-alpha.1 是**新 minor**，破坏项明显变多（`Session.snapshotEvents`/`eventAt`/
  `ownEvents` 标 `@deprecated`——仍在但「禁止新增调用」，替代是 `SessionMessageProjection`
  投影 + 异步分页；`agent/session-start` → 异步串行 `agent/created`；PTC 包/服务名统一
  `ptc-runtime`；工作流执行器改 `workflow-ptc`；`SandboxProvider.confine`/`ShellExecutor.start`
  改可取消异步；DeepSeek 默认 Messages 协议；移除 E2B、默认关 Ralph 等）。**逐项核查后仓库
  零命中**：typecheck / build 零漂移，未改一行业务代码。踩到的坑全在**打包侧**：
  ① `packageExtensions` 的版本键（`@0.1.5-rc.2`）必须同步改成新版本——官方剥 dependencies
  的问题到 0.1.6-alpha.1 **仍未修复**（实测 primitives / settings-plugins deps=0）；
  ② 即使键改对了，官方**代码新增裸导入**照样炸：0.1.6 的 primitives 新增
  `import { structuredPatch } from "diff"`，vitest 报 `Cannot find package 'diff'`；
  在 `packageExtensions` 补 `diff: ^8.0.4` 后 8 包 1007 用例全绿。**排查手法：直接扫官方包
  lib 的真实裸导入**——pnpm 虚拟存储目录名会被截断（形如
  `@deepseek-ai+dsh-client-ui-_b15d833…`），**不能用完整包名匹配**，要用
  `-like '@deepseek-ai/dsh-client-ui-*'` 前缀匹配，再进内层
  `node_modules/@deepseek-ai/<pkg>` 读 manifest 对比 dependencies。另：改
  `packageExtensions` 会让 pnpm 重建 node_modules，Windows 上若报
  `ERR_PNPM_PACKAGE_MANAGER_REMOVE_MODULES_DIR`（拒绝访问）多半是 VS Code 扩展瞬时占用，
  **直接重试即可**（探测法：对该目录 `Rename-Item` 能成功说明已无占用）。

- **2026-09-17（dsh-desktop-shell 整壳冻结：WebView2 browser 进程自旋 + 宿主主线程被同步调用冻死）**：
  用户报「多个会话任务进行时（会话里还有子代理）客户端壳偶尔卡住、无法交互，同一页面在浏览器里
  正常」。现场靠**外部脚本采样**才看出（壳自身当时零证据），实测：
  ① 壳的 `msedgewebview2.exe` **browser 进程单个 UI 线程持续 100% 单核 Running 35 分钟**
  （累计 2097s CPU），其余 59 个线程全 0；renderer 8–24%、GPU 0–2%；
  ② 页面**整体冻结**（相隔 7 秒两张窗口截图逐点比对 0% 变化、无新帧合成）；
  ③ 窗口消息泵一开始正常（`WM_NULL` 11ms 应答、`IsHungAppWindow=false`），但用户实测
  **拖拽/最小化同样失效**——`decorations:false` 下标题栏是注入的 HTML，输入也走 WebView2 分发；
  ④ 之后宿主主线程**也**被冻死：`IsHungAppWindow=true`、`WM_NULL` 超时，而**宿主 CPU 冻结在
  9.23s 不增长**——CPU 不涨说明是**阻塞在同步 WebView2 调用**里而非忙（`Resized` →
  `set_bounds` 最可疑，时间上与一次 `ShowWindow(SW_RESTORE)` 吻合）；
  ⑤ 宿主 6 小时累计 CPU 仅 9.11s → **不是 tauri invoke/IPC 风暴**；句柄稳定（1386）→ 与
  WebView2Feedback#5672 的 handle leak 形态不同，但该 issue（UWP `EmbeddedBrowserWebView.dll`
  自我维持 `0x401/kMsgHaveWork` 消息循环、缺 CAS 去重、Runtime 113/151 复现）行为特征高度一致；
  **宿主类型不同（UWP 进程内 vs 我们 Win32 进程外），不可直接确诊**；#5672 一个多月零人工回复、
  #4792（Win10 UI 100% CPU）两年零评论 → **等官方修复不能当计划**。
  **0.1.1 处置：只加埋点、不改行为**（新增 `src-tauri/src/health.rs` + lib.rs 17 处接入）：主线程
  跨进程调用埋点（名称 + 起始时刻，可答「卡在哪一次调用、已多久」）、独立线程健康采样（主线程 ping +
  WebView2 全进程 CPU/内存/线程/句柄，60s 环形缓冲）、窗口事件环形缓冲、异常 dump（**含卡死前历史**，
  写 `logs/shell-health.log`，日常零输出）。**踩到的两个坑**：① **只按 `parent == shell_pid` 过滤
  进程只能找到 1 个 WebView2 进程**——只有 browser 是壳 spawn 的，gpu/utility/renderer 由 browser
  再 spawn，必须取全量快照后从壳做**后代遍历**（修复后实测 7 个：browser 65 线程 / gpu 42 /
  2×utility / 2×renderer，与外部脚本观测一致）；② **`WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS` 环境
  变量无效**——wry 自己设置了 `AdditionalBrowserArguments`，会覆盖它，要开调试端口必须在代码里加
  （wry `with_devtools` / tauri devtools 配置）。**另两条现场教训**：③ tauri 2.11.5 的
  `Window::set_effects` 把内部错误 `let _ =` 丢弃、恒返回 `Ok` → `lib.rs` 里
  `if set_effects(Mica).is_err() { …Acrylic… }` 的**回退分支是死代码**（Win10 上既无 Mica 也无
  Acrylic，「纯色兜底」日志永不出现；`GetWindowCompositionAttribute` 无 accent policy 印证）；
  ④ **强杀壳会连带杀死它 spawn 的 dsh 服务**（实测：杀 `dsh-desktop-shell.exe` 后 node 服务一并
  消失、正在跑的大任务中断）——卡死恢复顺序应是**先结束 CPU 最高的 `msedgewebview2.exe`**
  （browser 进程），再考虑杀壳。**验证手法**（壳无测试设施）：`SuspendThread` 挂起主线程 12s →
  看门狗应在 2 次采样（6s）内 dump 且只 dump 一次；日常运行零 dump。临时脚本在
  `/tmp/dsh-shell-perf\`（不入库）。

  **2026-09-18 收尾（0.1.2）：上面这套 0.1.1 埋点已整体移除**——删掉 `src-tauri/src/health.rs`
  整块（607 行）、lib.rs 全部接入（14 处 `traced` + 2 处 `note_window_event` + `mod health;` +
  setup 里的看门狗线程与 `shell-health.log` 初始化），Cargo.toml 的
  `Win32_System_Threading` / `Win32_System_Diagnostics_ToolHelp` / `Win32_System_ProcessStatus`
  三个 feature 一并回退；壳行为回到 0.1.0，只保留 `shell.log` 的基础日志（启动 / 导航 / 通知 /
  托盘 / 窗口焦点 / 错误），够后续排查其它问题。**同时修正本条的两处结论**：
  「句柄稳定 → 不是 #5672」**不成立**（起旋瞬间句柄 +64/+4、结束后回落，是伴随量不是判据）；
  「一旦自旋就不会自愈」**也不成立**（自旋随上游负载停止而结束，09-17 那次 33 分钟是「刚停又被
  点着」的首尾相接形态，实测 12:18–12:20 五连发、间隔仅 3~5 秒）。根因最终定性在壳之外：
  **Chromium browser 进程忙循环**，Chrome 153.0.8010.52 / Edge 153.0.4234.32 / WebView2
  153.0.4234.32 三宿主线程级形态同构（单个 tid `Running`+`AboveNormal` 吃满单核、其余线程
  全 Wait、句柄不动、renderer 只是正常重渲染），触发器是 DSH 前端「拖滚动条 / 拖分栏手柄」这条
  未节流的高频 `pointermove` 路径（干净 profile、移除全部第三方插件后仍复现）；0.1.3 里那版
  「ShowWindow 隐藏+显示打断自旋」的自动干预随本次清理一并移除。**取证一律走壳外脚本**
  （`/tmp/dsh-shell-perf\`，不入库）；需要再观测时优先扩展外部脚本，不要再往壳里加埋点。

- **2026-09-17（dsh 0.1.6-alpha.2 升级：设置入口换槽位 + 会话状态源第三次搬家）**：
  alpha.1 → alpha.2 只隔 2.5 天，但包面很大（74 个子包全量发版；新增 6 个：`dsh-hmr` /
  `dsh-plugin-manager` / `ui-plugin-manager` / `ui-sidebar-browser` / `workspace-changes` /
  `office-to-pdf`）。**逐包 tarball diff 后，仓库只有两处真破坏**：
  ① **设置分区的插件页槽位改名（keyed → list，且换了声明方）**：`settings.plugin.item`
  （keyed，key = settings namespace）与 `SettingsPluginItemOwnerProps` 随
  `ConfigurablePluginsTab`/`PluginCard`/`tab-store`/`slot-contract` 一起被删除。官方把插件配置
  搬到**侧栏「插件」页**（`ui-plugin-manager` 的 `plugins.item` / `plugins.bundle.config` /
  `plugins.row.config`），设置里的「插件」分区退化为只读清单。（**注：本条原写作「第三方独立
  插件（非 bundle）唯一可用落点是 `settings.plugins.tab`」——该结论同日已被推翻：本仓库每个插件
  本身就是组合包，正确落点是 `plugins.bundle.config`，见本文末「2026-09-17（同日纠正…）」与
  「UI 一致性」第 0 条。**）本仓库四个插件（turn-status / usage-stats / input-history / desktop）
  最终都迁到了该槽。
  **注意：`dsh-usage-stats` 与 `dsh-desktop` 的 `apply(ctx)` 是手写结构类型，slot 名不受编译器
  保护——改槽位时必须手工核对这些包，typecheck 不会报错（`dsh-desktop` 因此在本版静默失效过，
  这正是「手写结构面导致静默失效」的又一例）。**
  ② **会话状态源合并（同一事实第三次搬家）**：会话行字段 `completed`（完成提醒）与
  `ctx.uiSession.pendingInteractions`（待交互）双双移除，合并为 `ctx.uiSession.sessionStatus`
  （`HostObservable<SessionStatusSnapshot>` = `ReadonlyMap<SessionId, {running, pendingInteraction,
completionUnread}>`）。dsh-desktop 通知桥已改为从该快照派生：`buildListState(snapshot, status)`
  读 `completionUnread`，`pendingFrom(status)` 折算 `pendingInteraction.kind`；`uiSession` 侧
  改用官方 `UiSession` 类型断言（`type StatusFace = UiSession['sessionStatus']`），**字段再改名
  即编译错误**，不再重演「行字段 → pendingInteractions → sessionStatus」每次都静默失效的循环。
  打包侧两个坑：③ `packageExtensions` 版本键照例同步（官方剥 dependencies 到 alpha.2 仍未修），
  且 **primitives 又新增裸导入 `simple-icons`**（SiteGlyph / LinkIcon 的已知站点标记），不补则
  vitest 报无法解析；④ **改过 `packageExtensions` 后 `CI=true` 会撞
  `ERR_PNPM_LOCKFILE_CONFIG_MISMATCH`**（packageExtensionsChecksum 失配，CI 默认冻结 lockfile）——
  升级安装必须 `pnpm install --no-frozen-lockfile`。另：本机 pnpm 下载官方包实测慢到 12 KiB/s
  （simple-icons 6.5MB 下了数分钟），**没有输出不等于死锁**，用 `--reporter=append-only` 落盘日志
  再判断；把输出套进 `| Select-Object -Last N` 会缓冲到进程结束，等于自断观察手段。
  验证基线：`pnpm typecheck` / `pnpm build` / `pnpm lint` 全绿，串行 `pnpm test` 105 个文件
  1008 个用例全通过。
- **2026-09-17（同日纠正：插件配置的落点是 `plugins.bundle.config`，不是 `settings.plugins.tab`）**：
  上一条记录里「第三方独立插件（非 bundle）唯一可用落点是 `settings.plugins.tab`」是**错的**。
  用户实测后指出「插件的设置配置项好像没有迁移到新的插件设置中心的 UI 标准」。复盘：
  ① **错在把「不是官方插件」当成了「不是组合包」**。官方三个配置 slot 按**谁是注册方**划分：
  `plugins.item` 是 list、**官方插件专用**（已被 ui-settings-plugins 的四个宿主平面配置页占满）；
  `plugins.bundle.config`（keyed，键 = **组合包名**）给组合包自己的配置；`plugins.row.config`
  （keyed，键 = `<包名>#<行 id>`）给组合包内**某一行**的配置（该行会多出一个「配置」控件）。
  本仓库每个插件**本来就是组合包**——`packages/*/package.json` 有 `dsh.bundle.patch`，profile 的
  `dsh.profile.bundles` 里逐个列着它们，patch 的行 id 就是包名。**核查手法（30 秒）**：读
  `~/.dsh/profiles/<name>/package.json` 的 `dsh.profile.bundles`——自己的包在不在里面，直接决定
  能不能用 bundle / row 两个 slot，不用猜。
  ② **换 slot 必须同时换 UI 形态**。官方 `PluginConfigForm` 的契约是「页面自绘标题/图标/面包屑，
  条目只提供表单本体」「只有保存才写入，离开页面即丢弃全部暂存编辑，**没有放弃控件**」：所以旧
  PluginCard 的折叠头、chevron、「未保存」徽标、「放弃修改」按钮**全部要删**；页脚只剩
  `[失败提示][保存]`，保存的 disabled 条件是 `!dirty || invalid || saving`；命名空间未就绪时渲染
  `unavailable` 文案而不是静默不渲染。CSS 也整体对齐官方新基准：`.form` 无边框无底色无圆角、
  字段分隔与输入框边框改 `0.5px`（`border-l2` / `border-l4`）、字段校验错误色改
  `state-error-primary`（保存失败仍是 `label-error`，两个 token 官方并用）。
  ③ **注册要拉 `SlotMap` 声明**：`ctx.slots.inject('plugins.bundle.config', …)` 想通过编译，必须从
  `@deepseek-ai/dsh-client-ui-plugin-manager/client` 做 type-only import（`import type {} from …`），
  否则 tsc 报 slot 名「not assignable to parameter of type …」。四个包的 devDependencies 都加了该包
  （它同时带来 `PluginConfigViewProps` 契约类型）。
  ④ **迁移一口气暴露三处「手写结构面」**：`dsh-desktop/src/client/index.tsx` 的 `ClientCtx` 与
  `dsh-usage-stats/src/client/index.ts` 的 `apply(ctx: {…})` 都是手写 interface、
  `slots.inject(slot: string)` —— `dsh-desktop` 因此**在 alpha.2 下静默失效**（仍注册已删除的
  `settings.plugin.item`），而 `pnpm typecheck` 全绿。**这是同一个坑的第三、四例**；根治办法是改用
  官方 `Context as ClientContext`，在改到之前**至少**把 `slot: string` 收紧为 `keyof SlotMap`
  （两包待办）。
  ⑤ **删变量后必须 grep 残留引用**：`dsh-desktop/src/client/card.tsx` 原先靠
  `useEffect(…, [open, serviceStatus])` + `if (!open) return` 实现「展开时查询服务地址」，删掉
  `open` 状态后该标识符**静默解析成全局 `window.open`**（恒真、不报错）——改成挂载即查询，
  并把对应测试从「每次展开重新查询」改成「重新挂载后重新查询」。**「没报错」不等于「没用到」。**
  ⑥ **flaky 与真失败要分开**：本轮串行全量跑出现过 1 次 `dsh-usage-stats/test/sync-wiring.test.ts`
  失败，复跑（整包 + 单文件）全绿——与 2026-09-11 记录一致，判定失败前先复跑。
  验证基线：`pnpm typecheck` / `pnpm build` / `pnpm lint` 全绿，串行 `pnpm test` 1008 用例通过
  （偶发 1 例 flaky 已复跑确认）；`pnpm pack:local && pnpm install:local` 部署后，profile 内四个插件
  的 client bundle 均含 `plugins.bundle.config`，官方 `ui-plugin-manager` 亦声明该 slot。

- **2026-09-18（mcp-manager / settings-sync 补齐迁移：先落点、后视觉两阶段）**：9-17 那次迁移只改了
  四个插件，`dsh-mcp-manager` 与 `dsh-settings-sync` 漏了（用户判据：「有几个插件遗漏了」）——
  **盘点要按 profile 的 `dsh.profile.bundles` 逐个核，不能凭印象**（两个包当时仍在注册
  `settings.section`）。两阶段：① 落点（注册改 `plugins.bundle.config`、文件/组件改名
  `McpSettingsSection`→`McpPanel`/`SyncSection`→`SyncPanel`、删掉只服务于旧卡片的 `close` prop、
  加注册钉子测试）；② 视觉（交互原子换官方 primitives、删自绘标题、行/字段对齐官方基准）。
  踩到并修掉的（多数是**「没有任何报错」的失效**）：
  ① **「编译通过但静默没注册」是这类迁移的头号风险**（槽位名在手写结构面里不受编译器保护）：
  注册钉子必须断言 `inject('plugins.bundle.config')` + `key === 包名` + **没有** `settings.section`，
  部署后再对**已安装产物**（profile 里的 `lib/client.js`）grep 一次，并与仓库构建**比 SHA256**。
  ② **CSS Modules 类名引用不会被 typecheck 抓到**：把 `<input>` 换成官方 `Input` 后残留的
  `styles.input`（类已删）渲染成字面量 `className="undefined"`，UI 静默走形。新增
  `test/style-guards.test.ts`（类名定义 ↔ `styles.X` 引用双向校验、0.5px 边框、禁旧 token、
  禁硬编码色、禁死类）当场抓到一处；两个包各一份。
  ③ **官方 primitives 的 `Input` 与官方配置表单字段不是同一个基准**（详见「UI 一致性」第 6 条）：
  primitives 是工具条形态（32px/bg-layer-1/14px），同屏官方配置表单是 34px/bg-layer-3/13px；
  表单字段按后者覆盖几何与底色，否则同一页上下两种输入框高矮不一（还差 1px 的 content-box 陷阱）。
  ④ **浏览器把 0.5px 报成 1px**：`getComputedStyle().borderTopWidth` 在 DPR=1 下对 0.5px 返回
  `1px`（官方「卸载」按钮同样报 1px）。**别据计算值判定「用了 1px 边框」**，要看源码/构建产物；
  样式守卫里也只拦 `border: 1px solid`（虚线/点线装饰除外）。
  ⑤ **`pnpm install:local` 会被运行中的桌面壳卡住**（Windows 锁 `dsh-desktop-shell-win32-x64`）：
  脚本在装该包时以 exit 1 退出，但**其余包通常已装完**——别看到 exit 1 就以为部署没生效，
  逐个 grep 产物核对即可；**也不要为了重装去强杀壳**（会连带杀死它 spawn 的 dsh 服务）。
  ⑥ **`Copy-Item` 覆盖 profile 里的 bundle 必须加 `-ErrorAction Stop` 并断言字节数**——PowerShell 的
  非终止错误会让「复制失败」看起来像成功（本次实测：第二次定点替换静默失败、页面仍是旧 bundle，
  靠字节数比对才发现）。定点替换（先删再拷，NTFS 硬链接会连带改写 pnpm store）是验证 UI 的最短
  路径：刷新页面即生效，不必打包安装。
  ⑦ **官方 primitives 在第三方 bundle 的运行时可用**（真机验证：console 零报错），但**官方
  `Modal` 没有焦点管理**、`StateDot/Tag/Switch` 不接受任意透传属性——三条都写进了「UI 一致性」第 6 条。
  ⑧ **vitest 里 inline 官方包的粒度会影响性能**：宽匹配 `/@deepseek-ai\/dsh-client-ui-/` 会把整条官方
  UI 依赖链塞进 Vite 管线，transform 负载能把别的包的 5s 超时用例压爆（子代理实测连续 2 次各挂 2 例）；
  收窄成实际用到的包名后连续 4 次全绿。
  验证基线：`pnpm typecheck`/`pnpm build`/`pnpm lint` 全绿；串行全量（`--no-bail`）8 包 108 文件
  1022 用例通过（`dsh-desktop` 的 bing-wallpaper 一例网络 flaky，复跑通过——与 9-11/9-17 记录一致）；
  部署后 profile 内两个 bundle 与仓库构建 **SHA256 逐字节一致**，真机（CDP）断言：两条详情页
  `[data-plugin-config]` 为真、控制台渲染、设置弹窗导航只剩「通用设置/模型/内置插件/Agent 预设/
  已归档会话」、页面 console 零错误。

- **2026-09-20（长会话「拖拽即卡死」定性为 Chromium UI 线程忙循环 → 三个本地性能补丁 + 重放文档）**：
  用户在大会话里拖滚动条/分栏手柄/宽度手柄时整个浏览器冻结 30–140 秒（自愈、不丢数据）。外部采样定性：
  浏览器主进程**单线程 100% 单核**、线程起始地址 `chrome.exe+0x21A170`、优先级 AboveNormal、
  RIP 稳定落在 `chrome.dll+0xAD1xxxx` / `+0x3A86xxx`；期间 renderer CPU 几乎不增长、`IsHungAppWindow=true`。
  Chrome/Edge/WebView2 153.x 全复现，干净 profile 同样复现。**六个零 JS 静态页对照实验**把变量拆开：
  与前端 JS 无关（拖**原生滚动条**——不派发页面事件——照样冻结）、与 CSS 无关（同一份 DOM 删光样式仍冻结），
  决定性变量是 **DOM 深度重量 = 元素数 × 平均嵌套深度**：≤2.1 万从不冻结、≥7.2 万稳定冻结（大会话 ≈9.2 万）。
  已实测无效：rAF 合并、限频 8 次/秒、消除强制重排、回合级 `content-visibility`（主线程 −37%）、
  去掉自定义 `::-webkit-scrollbar`（−33%）、外部最小化/还原、SuspendThread(热点线程)、杀 renderer 进程
  （忙循环自我维持，只能自行耗尽）。**根因在 Chromium，本地只能做「数量级削减」**，故直改官方客户端逻辑：
  ① `dsh-api-session-controller` 会话可见窗口 50→12（`maxMessages`，含 `loadOlder`；`loadThrough` 200→100）；
  ② `dsh-client-ui-chat` 折叠门控去掉 `&& !historyIncomplete`（官方只要有更早历史未加载就把整篇折叠关掉，
  思维链/工具行全部展开渲染 —— 用户可见的官方缺陷）；
  ③ 折叠改**真卸载**（官方 `useSearchableHidden` 只挂 `hidden="until-found"`，**节点仍在 DOM**，
  所以官方折叠对本次卡顿毫无帮助）。工具与流程：`scripts/dsh-local-patches.mjs --apply|--revert|--version`
  （自动发现 pnpm 各代际、锚点失配明确告警、备份到 `~/.dsh/patches/dsh-local-patches/`）+
  `scripts/verify-dsh-local-patches.mjs`（自签 cookie 校验**服务端真的在发补丁后的 bundle**，四项全 ✓ 才算生效）。
  完整说明（升级后重放流程、判定阈值、浏览器控制台自检片段、官方修复后的收尾）见
  `docs/dsh-local-perf-patches.md`；上游报告与零 JS 复现页在 `/tmp/dsh-shell-perf\`（不入库）。
  **教训（2026-09-20 已修正，原判断被实测推翻）**：冻结压力 ∝ **被绘制/可命中测试**的 DOM 子树，
  与「DOM 里有多少节点」无关 —— 零 JS 对照实验（`/tmp/dsh-shell-perf\lab-hide`，端口 3102）显示：
  同一份 8,321 元素的重 DOM，**可见时卡死**，而 `display:none` / `visibility:hidden` /
  `content-visibility:hidden` / `hidden="until-found"`（官方折叠同款）**四种隐藏方式全都不卡**
  （`visibility:hidden` 连 layout 都照做也不卡 ⇒ 与 layout 成本无关）。因此**官方折叠本身是有效的**，
  真正的问题是门控 `&& !historyIncomplete` 把长会话的折叠关掉了（详见
  `docs/dsh-local-perf-patches.md` 第十节）。**方法论教训：不要在「看起来等价」的机制上做推断
  （hidden 是否等于不渲染），要用最小对照实验定论——这次推断错误的方向还正好是更悲观的一侧。**
- **2026-09-20（dsh-turn-fold 复活重写 0.2.0：官方 API 版窗口策略）**：把已归档的
  `packages-archived/dsh-turn-fold`（0.1.1 的 DOM 折叠实现）复活并**整体重写**为 0.2.0：
  自动续页 + 空闲回收 + 组合包配置，**不改官方 DOM、不注入样式、不包装官方对象方法**。
  复活步骤：`git mv packages-archived/dsh-turn-fold packages/dsh-turn-fold` → 删 package.json 的
  `dsh.retired` → 删旧实现源码与测试 → 根 `pnpm install`（归档目录不在 workspace，移回后
  必须重装才会被纳入 workspace 与聚合命令）。实现要点与真机数据见
  `docs/dsh-local-perf-patches.md` 第十一节。**四条可复用的经验**：
  ① **会话级"零 UI 探针"要挂 list 槽，别挂 single 槽**：想拿"当前显示的会话"（官方
  `SessionStandardProps` 提供 `sessionId`）最省事的办法是注册一个渲染 `null` 的组件进会话级槽位，
  但 `conversation.session.header.corner` 是 **single 且官方已占用** —— 再注册会抛
  `single slot "…" already has a registration at priority 0 …`，**表现为页面里的一条未捕获异常，
  其余注册照常执行、功能表面正常**（本次实测：探针没挂上，只从 console 才发现）。改用
  **list** 槽 `conversation.session.header.utilities`，且**list 槽注册项必须有 `id`**（缺则
  tsc 直接报 `Property 'id' is missing`）。**槽位清单与 kind/scope 在官方包 .d.ts 里可直接枚举**
  （`'<name>': { kind: 'single'|'list'|'chain', scope: … }`），别靠猜。
  ② **官方按钮按结构定位，不按文案**：官方「加载更早」按钮在 `[data-chat-flow]` 下**不属于任何
  `data-chat-flow-key` 行**的包裹层里 —— 该结构跨语言稳定，文案（`chat.loadOlder`）会随 locale 变。
  ③ **在途/运行状态用官方快照字段**：`SessionSnapshot` 有 `loadingOlder` 与 `running`，
  比自己用"按钮 disabled / 找 DOM 标志"判断准确得多（本次先用后者，核实 .d.ts 后改为前者）。
  ④ **profile 是 live 加载，装插件不需要重启 `dsh web`**：`dsh.profile.patchReload: "live"` 实测生效 ——
  `pnpm install:local`（或定点替换 profile 内的 `lib/*.js`）后刷新页面即可：新插件的 client bundle
  立刻出现在页面 `/plugins/??…` 资源列表里，host 半边的设置命名空间也随之注册，组合包配置卡片
  当场可见。**这解除了"新插件必须重启服务、而服务正托管当前会话"的死结**（重启会杀掉正在进行的工作）。
  验证手法：CDP 无头脚本（`/tmp/dsh-shell-perf\cdp.mjs` + `tf-verify.mjs`）驱动真实长会话，
  断言「滚到顶部后 `scrollHeight` 增长（自动续页）」「回到底部空闲 90s 后 `scrollHeight` 回落且
  `scrollTop` 精确贴底（回收无漂移）」「console 零异常」——三项实测通过（5033→14630→5033）。
- **2026-09-20（dsh-input-history 在 0.1.6-alpha.2 静默失效：会话状态源又搬了一次家 + host 漏填必填的 requestBody）**：
  用户报「↑ 回忆历史输入在新版本里完全失效」。真实页面复现：会话有 25 行、composer 已聚焦、连按 ↑ 三次——
  草稿恒为 `""`、徽标不出现、**零页面异常、零 console**。两处独立根因：
  ① **客户端读了一个已不存在的字段**：`SessionListState.current` 在 0.1.6-alpha.2 被移除（导航归视图所有者），
  `ctx.sessions.list.getSnapshot().current` 恒 `undefined` → 会话 id 恒空 → `cache.reset(undefined)` 提前返回 →
  `currentInput()` 解析不到 SessionInput → 按键守卫直接放行按键：**不发请求、不报错、功能全灭**。官方本版的
  「当前会话」idiomatic 写法：`Object.values(state.byId).find((s) => (s.retainedBy.mainView ?? 0) > 0)?.id`
  （ui-layout / ui-workspace / ui-cordis / settings-general 同款）。修复落点
  `packages/dsh-input-history/src/client/session-current.ts`。**编译期为什么没拦住**：`import type {}`
  空绑定不保证把该包的模块增强带进 TS program，且 `skipLibCheck: true` 会把「内层 .d.ts 解析不到」静默降级成
  `any`——读一个不存在的字段照样 typecheck 全绿。**消费官方客户端结构一律用「具名」type-only import**
  （同 2026-09-11 那条）。② **host 半边漏填必填的 `ConnectionFetchRoute.requestBody`**（`'buffered'|'streaming'`）：
  官方 `createSharedFetchHandler.requestBodyMode()` 是「路径+方法命中就返回该字段本身」，拿到 `undefined` →
  走 streaming 分支 → `new Request(url, { method: 'GET', body: Readable.toWeb(req), duplex: 'half' })` 抛
  `TypeError: Request with GET/HEAD method cannot have body.` → webserver 捕获后 `res.writeHead(400); res.end()`。
  **判别特征：插件路由返回「裸 400」——无 body、无 content-type、无 CSP 头**；同机对照官方 `/api/file` 的 400
  带 body（`missing path`）+ 完整头，不存在的路由是 404 `not found`。官方代码运行时取证（临时脚本调真实
  `HostConnectionService.prototype.registerFetchRoute`）：修前 `requestBodyMode = undefined` /
  bridge `{branch:'streaming', threw:true}`，修后 `'buffered'` / `{branch:'buffered', threw:false}`；
  顺带确认 `assertFetchRoute` **不校验**该字段，所以漏填只有运行时才炸。**duck-typed 接口抄官方签名时，
  必填字段漏一个就是一个静默的运行时 400。**
  回归钉子：`scripts/probes/input-history.mjs`（场景：打开有历史的会话 → 真实鼠标点 composer → ↑ → 断言
  「插件确实请求了 `/api/dsh-input-history`」「草稿被换成历史文本」「`历史 n/m` 徽标出现」「零页面异常」）
  - 9 个单测（`test/session-current.test.ts`、`test/session-tracking.test.ts`，后者用真实 `apply()` +
    记录式假 ctx）。**反向验证**：改回读 `.current` → 5 个用例失败；把修复前的 `client.js` 放回 profile →
    场景 `ok:false` + `插件发起过API请求:false`（静默失效原样复现）。**修完 host 必须重启 `dsh web`**：
    客户端 bundle 按请求读、刷新页面即生效，但 host 路由注册在进程内存里——只换文件不重启，
    `/api/dsh-input-history` 仍是那个裸 400（插件降级到「窗口内可见历史」的旧路径，表面能用、拿不到完整历史）。
- **2026-09-20（浏览器探针两个新坑：会话行/工作区行同为 treeitem；composer 草稿按会话持久化）**：
  ① **`[role=treeitem]` 同时匹配工作区（project）行与会话行**：project 行带 `aria-expanded`、session 行带
  `aria-selected`（**用 aria 属性区分，别用哈希类名**）。探针候选若不过滤会点到分组头——**点它只折叠/展开分组、
  不切会话**，于是「打开会话」的断言在**上一个会话**上照常通过，看起来一切正常（实测
  `打开的会话: "Downloads"` 其实是工作区名）。修复：候选与点击一律用 `[role=treeitem][aria-selected]`。
  ② **composer 草稿按会话持久化在 `localStorage['dsh.conversation.<sessionId>']`（`{"draft":…}`）**，↑ 回忆
  必然改草稿 → 探针会给用户留下残稿（本次确实污染了 3 个历史会话的输入框，事后逐一清空）。场景必须自带草稿
  卫生：**草稿非空就跳过该会话**（绝不覆盖用户正在写的草稿）、跑完清回空、并**读 localStorage 核对「落盘值」
  也空了**——只读 DOM 只能说「编辑器此刻是空的」，本次出现过「DOM 已空、重新打开又是旧草稿」的假绿。
  另：**别去打开正在运行的会话**，页面要接流式内容，`Runtime.evaluate` 会被拖到 60s 超时（全量盘点草稿的
  探针因此反复超时）。

- **2026-09-21（拖拽尺寸手柄卡顿：官方其实已节流，成本在"每帧 resize 重渲染"；顺便踩到工装会劫持用户的窗口）**：
  用户报"新会话只有一轮、AI 流式输出中拖会话区尺寸手柄就卡几秒"。**先纠正本文件 2026-09-18 收尾里的措辞**
  ——那里写"触发器是 DSH 前端『拖滚动条 / 拖分栏手柄』这条**未节流**的高频 pointermove 路径"，
  实测官方**是节流的**：`dsh-client-ui-layout` 的 `DragHandle` 注释即 "pointer capture, **rAF-throttled**
  dx reports"，`onPointerMove` 用 `frame.current ??= requestAnimationFrame(...)`，`onPointerUp` 还会
  `cancelAnimationFrame`。真正的成本在它下游：`AppFrame` 的 `ResizeObserver → actions.setViewportWidth(width)`，
  而 `AppFrame` 订阅 `layoutInfo.viewportWidth` ⇒ **每拖拽帧都重渲染整棵三栏框架（含会话列）**；
  同时 `dsh-client-ui-conversation` 里有 8 处 `flushSync`、全仓库 `startTransition`/`useDeferredValue`
  **0 处** ⇒ 流式更新是同步优先级、不会给拖拽让路。**"某条交互路径卡"要先分清是"事件太密"还是
  "每帧的渲染成本太高"——前者查节流，后者查订阅关系（本例就是 store 订阅把单列 resize 放大成全框架重渲染）。**
  落地：`dsh-turn-fold` 0.3.0 增加 `dragFreeze` 开关（拖拽期间冻结正文重排，默认关闭，见
  docs/dsh-local-perf-patches.md 第十二节）。
  **工装侧两条硬教训**：① **对用户正在使用的窗口只能用 `--no-navigate`**——`Page.navigate` 会切会话、
  清掉页面内状态，本次连续几次导航让用户看到"窗口老是切换会话"（我先误判成 DSH 的问题）；
  ② `/json/list` 有多个标签时**必须优先选 DSH 那个标签**（否则挂到 about:blank 上，探针"装上了却读不到数据"），
  `openApp` 已按 origin 前缀选目标。另：**遗留的无头探针实例会占着调试端口，使 `--headful` 启动被
  "复用"而不产生窗口**（用户看不到窗口就是这个原因）——启动前先清掉端口上的旧实例。
  **复现边界**：headless 合成拖拽（125Hz/2s）实测始终 ~10ms/次、57–60fps、零长任务，**复现不出真实窗口的卡顿**；
  真实可见窗口里同一次拖拽能把 `Input.dispatchMouseEvent` 堵到 **>15s**。⇒ 冻结/卡顿类问题**必须在真实可见窗口里
  复现**，headless 只能做功能断言；而"我自己 launch 的 headful 窗口可能根本不上屏合成"，所以这类复现要么请用户
  亲自开一个带 `--remote-debugging-port` 的窗口，要么明确说明无法复现。

- **2026-09-21（"冻结没管住布局"：width 被 flex-basis 忽略；顺带把探针 profile 的种数据自动化）**：
  用户实测反馈"dragFreeze 效果不明显，拖拽中正文照样重排（3 行变 2 行）"。根因：冻结只写了内联
  `width`，而 `[data-chat-flow]` 是 **flex 子项**，主轴尺寸由 `flex-basis` 决定 ⇒ `width`
  被布局忽略。**教训：给容器"钉尺寸"必须钉布局实际采用的那一维**——flex 子项要
  `flex-grow/shrink/basis`，grid 子项要 `grid-area`/`justify-self`，只写 `width` 在 block
  布局里对、在 flex 里静默失效（注意冻结瞬间宽度确实等于原值，肉眼与 `getBoundingClientRect`
  都看不出问题，只有拖动后才暴露）。另：**一律用 flex 长手属性**——简写 `flex` 的
  `removeProperty('flex')` 清不干净（jsdom 里长手残留，单测当场抓出）。
  验收指标也要选对：**"正文容器宽度是否跟随列宽"才是判据，"行数"只在跨过换行边界时才变**
  （本次 A/B：冻结关掉时容器 835→745，行数却仍是 19 行 ⇒ 只看行数会把"没生效"误判成"生效"）。
  同时把探针 profile 的种数据全自动化（`scripts/probes/drag-freeze.mjs`，不再需要用户手点）：
  ① hero 判定 = `[data-composer-seat] button[aria-label="选择工作区"]` 是否存在，点击后
  **弹窗不是 `role=dialog`**，条目是 `button[class*="_item_"]`（hero 上那个同名按钮是
  `pXSMma_workspace`，按 innerText 找会点错）；② 会话行是 `[class*="sessionRow"]`，选行必须
  **同时排除"进行中"与"最近几分钟"**（第一行是"新会话"、没有时间戳，只按"无进行中"过滤会点到它
  ⇒ 打开空白会话、断言全灭）；③ **`--keep-open` 的窗口跨 pwsh 调用留不住**（工具调用结束即回收
  子进程、调试端口随之关闭）⇒ 种数据与断言必须在**同一次运行**内完成，不能"先种好再分步迭代"；
  ④ 探针 Chrome 每次跑完自动退出，所以"端口无响应"是正常现象，不是崩溃。
- **2026-09-20（dsh-input-history 第二轮：↑/↓ 往返「第二次就不对」+ 空行越按越多，同一个根因）**：
  用户报告两个现象：① 切会话后第一次 ↑/↓ 正常，第二次起 ↑→1/n、↓→**0/n 却仍显示最新条目**、要再按一次 ↓
  才回空；② 反复往返到空输入框时，空行 1→2→3 越来越多（输入框越按越高）。
  **根因：插件的草稿读的是 `editable.innerText`，而 Lexical 编辑面「视觉为空」时 innerText 是 `"\n"`
  （官方草稿是 `""`——localStorage 的 `dsh.conversation.<id>` 镜像里就是 `{"draft":""}`）。**
  于是 `liveDraft` 被捕获成非空：① `navStep` 在最新条目按 ↓ 时走「越过最新」哨兵位（cursor =
  entries.length：徽标 0/n 但仍显示最新条目）；② 离开导航时把 `"\n"` 写回 Lexical → 每轮多一个空段
  （实测 blocks 1→2→5→14、高度 36→52→124→340）。
  **修复**：官方权威草稿是 `SessionInput.state`（`InputState.draft` = 编辑器的剪贴板文本投影），改为
  「官方 store 优先 + DOM 兜底 + 统一空白归一」，并**空→空不写回**（官方 `setDraft('')` 会重建空段，
  这种无意义写入正是空行的执行者）。新增 `src/client/draft-source.ts`（`normalizeDraft` / `readDraft` /
  `shouldWriteDraft`，10 条单测）。
  **探针必须做往返断言**（`scripts/probes/input-history.mjs`）：↑ 后**一次 ↓ 必须回到空草稿且徽标隐藏**，
  且块数/高度不得随轮次增长——只断言「↑ 能回忆出文本」会漏掉整类状态机 off-by-one。红→绿证据：同一场景
  在修复前 `ok:false`（↓ 后仍是最新条目、blocks 2/5/14、高度 52/124/340），修复后三轮逐项一致。
  **教训：别用 `innerText` 当「用户输入的文本」——它把视觉为空读成 `"\n"`、把块结构读成额外换行；
  能用官方状态就别读 DOM，读 DOM 也必须在边界处归一。**
