# Agent 规则（供 AI 助手开发/修改本仓库时遵守）

> 优先级：本文件 > 项目 README。每次改动插件前先通读，尤其「UI 一致性」一节——这是反复犯过的错误。
> **规则与取证分离，别把过程塞进每轮上下文**：本文件＝现行规则（始终在上下文，与全局
> `~/.dsh/AGENTS.md` 共享 65,536 B 预算，写爆会让全局那份被整份丢弃）。
> 开发过程教训（症状 → 规则的速查表、逐条现场记录）**不随本仓库公开**，保存在维护者的本地
> 笔记目录中；本文件只写"下次还要照着做"的结论。
> **新教训**：改变了做法 → 改下面的规则小节；现场细节留在本地笔记，不进本文件。

## 通用

- 本仓库是 DSH 插件 monorepo：每个插件双面包（host `src/index.ts` + 浏览器 `src/client/`）。
- 依赖对齐运行环境：`@deepseek-ai/*` **0.4.0-rc.1**、cordis ~4.3.0、schemastery ~3.21.0、react/react-dom ^19.3。
  **升级必须整仓库一起升**（只升一个包会让 pnpm 把其他包的 peer 也解析到新版 ⇒ 两份 `dsh-session`、
  品牌类型不兼容），流程：6 个带官方依赖的 `package.json` + `pnpm-workspace.yaml` 的 `packageExtensions`
  版本键 + 本文件版本行 → 根 `pnpm install` → `pnpm typecheck` / `build`。
  官方自 0.1.5-rc.2 起**客户端 UI 包发布时 dependencies 被整体剥空**（0.2.2-rc.5 实测仍未修复），靠
  `packageExtensions` 复原——**每次升级都要同步版本键，并重扫官方包新增的裸导入**
  （`node -e` 遍历 `node_modules/@deepseek-ai/*/lib/*.js` 的 import 语句，比对是否都在 `packageExtensions` 里声明过）。
  **需要 0.2.3 才引入的槽位时不要只升那一个包**：pnpm 的 hoist 区放的是整仓库最常见的版本，
  官方 0.2.3 包的 d.ts 会解析到 hoist 区那份 0.2.2 的 slots，你的 `declare module` 增强就指向另一个实例
  （表现：`SlotMap` 全空、`does not satisfy the constraint 'never'`、`[BRAND]` 品牌类型缺失）。
  做法是按目标官方版的 d.ts 在本地补声明（0.2.3 时代样板 `session-panel-slots.ts`），运行时由宿主提供真实实现、
  构建期官方包全 external；**0.3.0 起官方 `ui-session-panel` 已发布 `conversation.session.panel.*` 类型，本仓库删除
  该样板、改用 `@deepseek-ai/dsh-client-ui-session-panel/client` 的声明。**
- 开发期日常改代码用 `pnpm dev`（watch 重建 + 同步进 desktop profile 已装目录，见下方「快速调试：pnpm dev」）；client 半改完刷新页面/HMR，host 半需重组（插件页开关或 agent 调 `set_plugin`）。发布/验收仍走 `pnpm build` / `pnpm pack:local && pnpm install:local*`。
  运行中的 DSH 装的是 `dist-tgz/*.tgz` 快照而非仓库源码：改完要 `pnpm pack:local && pnpm install:local`
  （官方桌面客户端跑 `desktop` profile，用 `pnpm install:local:desktop`——该 profile 被 Electron 应用独占，
  官方 CLI 硬编码拒绝、官方 GUI 又拒收 `file:` 规格，脚本自动走「直接模式」自写依赖/bundles 再 pnpm install；
  **装完刷新客户端页面**——2026-09-29 实测宿主会认 profile 变更自行重载插件树（`__DSH_BOOT__.entries` 74→75），
  但已打开的页面只在启动时读过一次 `__DSH_BOOT__`，不刷新拿不到新 client 半；仍未生效再重启客户端），或定点替换 `$DSH_HOME/profiles/<name>/node_modules/<pkg>/lib/`（**NTFS 硬链接，先删再拷**；
  `Copy-Item` 必须加 `-ErrorAction Stop` 并断言字节数，非终止错误会把失败演成成功）。
- **快速调试：`pnpm dev`（开发期热同步）**：常驻监听 `packages/*/src`、`locale`、`icon.svg`、`docs`，改动即用该包 `scripts/build.mjs` 秒级重建，并把 `lib/`+`locale`+`icon.svg`+`docs` **先删再拷**同步进 `$DSH_HOME/profiles/desktop/node_modules/<pkg>/`（绕开 pnpm 硬链接），**不做** `pack`/`pnpm install`。
  **为何不用目录链接安装**：实测 `install_bundle(本地目录)` 对"有依赖的构建插件"会踩 DSH 加载器依赖解析缺陷（`ENOENT .../node_modules/node_modules`，`application=failed`），无依赖插件才正常；故保留 tarball 拷贝结构改用拷贝同步。
  **生效**：client 半刷新页面（Client HMR 可能已自动推）；**host 半文件变化 HMR 不会自动重组**，需插件页把该插件关→开，或让 agent 执行 `set_plugin`（entryId 形如 `include:<patchId>`，免重启）。
  **范围**：只同步代码产物；改 `package.json`（依赖/exports/`dsh`）或新增包仍要 `pnpm pack:local && pnpm install:local:desktop`。`pnpm dev --once` 可只跑一次，`--filter <名>` 只处理匹配包。样板 `scripts/dev.mjs`。
- **全局快捷键的 `regions` 决定「要不要先点一下输入框」**：官方 keyboard 适配器只把焦点在
  `input/textarea/select/[contenteditable]` 里判成 `editable`，焦点在对话正文/页面任意处一律 `page`、
  在 `.xterm` 里是 `terminal`。只声明 `regions: ['editable']`（或在 resolve 里硬判 `region !== 'editable'`
  就 pass）= 用户必须先点输入框才触发。做法：`regions: ['page','editable']`，只在 `terminal` 让路；
  命令没有目标元素 ⇒ 目标会话要自己解析（当前主视图会话 `retainedBy.mainView` → 最近获得焦点的会话 →
  首个会话）。样板 `packages/dsh-quick-phrases/src/client/{index.ts,target-session.ts}`。
- **浮层（overlay/面板/对话框）抢走焦点后要把键盘还给 composer，必须「先恢复 DOM Range，再调官方
  `SessionInput.focus()`」，且要在浮层已卸载之后**：官方 `focus()` 是
  `rootElement.focus({preventScroll:true}); editor.focus()`，前一步会让浏览器把 DOM 光标落到可编辑区
  **开头**，Lexical 的 `onSelectionChange` 把它采纳成 offset 0，后一步只能 clone 这 0（现象＝「Esc 关闭面板
  后光标跳回开头」；只调 `editor.focus()` 反而保得住，但那不是官方契约）。可用顺序：浮层打开、焦点被抢走
  **之前**记下 `window.getSelection().getRangeAt(0).cloneRange()` + 当时纯文本（`selectionchange` 里持续抓也
  可以），关闭并卸载后 `removeAllRanges()/addRange(saved)` 再调官方 `focus()`；**草稿被浮层改过就不要恢复
  旧 Range**（偏移已失效）。样板 `packages/dsh-quick-phrases/src/client/caret-memory.ts`。
- 改完必须 `pnpm build && pnpm typecheck`，提交前 `pnpm lint && pnpm format` 须通过；
  改动符号前先用 grep 确认测试没有依赖它。`pnpm test`（vitest）在 DSH 沙箱内因 fork/exec EPERM 跑不了，
  需在普通终端执行；根 `pnpm test` 并行偶发假失败（本机资源竞争），先串行复跑再判定。
- 包管理器统一 pnpm（pnpm workspace，根 `pnpm-workspace.yaml`）：**依赖安装只需根目录一次
  `pnpm install`**（单一 pnpm-lock.yaml，prepare 自动构建全部插件）；聚合命令 `pnpm build` /
  `typecheck` / `test` / `lint` / `format`。**禁止子目录独立 install、禁止提交
  package-lock.json 或子目录 pnpm-lock.yaml、禁止手改 pnpm 管理的 lockfile**（改过 `packageExtensions` 后
  `CI=true` 撞 `ERR_PNPM_LOCKFILE_CONFIG_MISMATCH`，用 `--no-frozen-lockfile`）。
- **npm scope 统一为 `@sb156359098/*`**（scope 的 xxx 只能是 npm 用户名或组织名，与 GitHub 名
  `gif156359098` 无关），发布走 `pnpm publish:npm`（`scripts/publish-npm.mjs`）。
  **改名时必须同步四处**：`package.json.name`、`cordis.patch.yml` 的 `insert[].name`、
  `src/client/index.ts` 的 `plugins.bundle.config` 槽位 `key`、跨包依赖。git 直装的备用通道是
  `scripts/publish-git.mjs`（按需生成 `release/<pkg>` 分支，平时不推）。
- **打包内容由 package.json 的 `files` 决定，别漏 `docs`**：各插件 `README.md` 用 `./docs/images/*.png` 引用截图，`docs` 不在 `files` 里时 tarball 就没有图（README 显示破图）。现行 `files`＝`locale/*.json, lib, !lib/.css-src, docs, src, cordis.patch.yml, icon.svg`（`!lib/.css-src` 用 npm 的负模式排除构建中间产物，否则 tarball 里会多一份 `.css-src` 源码副本，turn-status 这类包白胖 100 KB+）（`README.md`/`package.json` 由 npm 自动收录）。改完可用 `npm pack --dry-run --json` 在包目录核对 `docs/images/*` 是否进包。
- **废弃插件一律移出 `packages/` 归档**（本地保留一份归档副本，不进公开仓库）：归档包不参与 pnpm
  workspace（根 install/build/typecheck/test 自动排除）；package.json 保留 `dsh.retired` 标记
  （`scripts/lib/package-discovery.mjs` 令打包/安装/发布脚本自动跳过，显式指定时警告后仍可执行）；
  已在 `.prettierignore` 与 eslint ignores 中。归档时顺手清掉根 `scripts/` 的硬引用、
  `dist-tgz/` 残留 tarball，**以及各 profile 的依赖残留**（`package.json` 的 `file:<dist-tgz>/<旧包>.tgz` +
  `dsh.profile.bundles`；留着会让 pnpm 连依赖树都解析不出来、该 profile 任何插件都装不动；
  `pnpm install:local` 现已能自愈这类残留）。恢复维护：把目录移回 `packages/`（先删目录内
  node_modules/lib 等生成物）+ 根 `pnpm install`。
- 思考与注释默认使用简体中文，代码与专业名词保留原文。
- **改目录布局/依赖布局时，必须同步所有"按目录写死"的逻辑**：包发现（`scripts/publish-git.mjs`、
  `scripts/lib/package-discovery.mjs`）、eslint/prettier 里按目录写死的 ignores、构建脚本对 `.pnpm`
  位置的假设。
- **跨机器/跨包管理器脚本必须显式解析目标可执行文件**，别裸依赖 PATH：`resolveDshInvocation` 多路解析
  （`DSH_BIN` → PATH 扫描 → pnpm 全局 bin → 全局安装的 `lib/bin.js` 直调 node）并打印命中了哪条；
  profile 位置用 `resolveDshHome`（硬编码 `~/.dsh` 会在 `$DSH_HOME` 变化时静默清理旧 profile）。

- **官方 API 的"可选扩展"一律降级调用**：宿主少一个方法不能让整个插件缺席——例如 schemastery 的
  `.volatile()` 只有 ≥3.18.3 有（profile 顶层那份由 pnpm hoisting 决定），裸调用会在**模块顶层**
  抛 `TypeError` ⇒ 插件整个 `failed to import`（审计只写这一句，真错误在崩溃日志
  `startup.messages`）。本仓库做法：包装成 `markVolatile()`（如 `packages/dsh-turn-status/src/volatile-field.ts`）。

- **host 侧注册"进程级资源"（webServer 路由…）一律挂到 fiber 的 effect scope**：官方
  `webServer.register()` **返回注销函数**，裸调用丢掉返回值时，fiber 卸载（profile 产物一替换就热重载）
  **不会**撤销注册 ⇒ 新 fiber 注册同一路径撞 `webserver: duplicate exact route "…"`，该 entry 激活失败，
  旧路由却留在进程里成僵尸（现场特征：旧路由仍返回 200、服务端回 unavailable、记账静默停摆）。写法同官方
  （dsh-client-hmr / dsh-host-open-in-app）：`ctx.effect(() => ctx.webServer.register({…}), '<label>')`。
  **两条配套事实**：① **从旧代码热重载到新代码那一次必然撞车**（旧 fiber 的路由清不掉）⇒ 修好也要
  **重启宿主**才干净生效；② `connection.fetch.register`（input-history 用）不受影响——官方内部已经
  `owner.effect(() => owner.webServer.register(…))` 包好了。钉子 `packages/dsh-turn-status/test/index-registration.test.ts` 的
  「路由注册随 fiber 卸载注销」（拆掉 `ctx.effect` 必红）。

- **会覆盖用户输入的按键判据，判不出来时必须"不动作"**：composer 的「`↑` 翻历史」这类破坏性劫持，
  几何/结构都判不出光标行号时返回 `unknown` → **只在空草稿时拦截**（唯一主用例），非空草稿一律放行给
  官方编辑器。行号优先按 **DOM 结构**数硬换行（`<br>`（排除 Lexical 的 `data-lexical-managed-linebreak`
  占位）+ 文本换行符 + 块边界），几何只做 soft-wrap 细化；按键守卫必须挡 `e.repeat` 与非折叠选区。
  「`getBoundingClientRect()` 返回全 0」在空行/元素边界上是**正常现象**，不是「未渲染光标」。
  （2026-11-30 空行误触事故的现场与竞品对照见维护者本地笔记）

- **0.3.0 起官方客户端 UI 包（primitives / slots 等）的包根只剩 Host 的 `apply`，组件与运行时全在 `/client`**：
  插件源码的**值**导入一律写 `@deepseek-ai/dsh-client-ui-primitives/client`（类型同路径，与包根同一份 d.ts）。
  vitest 里 `/client` 是浏览器 loader bundle（首行即要 `window.__ModuleLoader__`）⇒ 测试配置 alias 到官方随包
  `src/client/index.ts`（工具 `scripts/lib/vitest-primitives.mjs`）并开 `esbuild.jsx = 'automatic'`；只 inline 收窄到该包。
- **0.3.0 的会话面板槽位类型用官方包，不再本地补声明**：`conversation.session.panel.*` 由
  `@deepseek-ai/dsh-client-ui-session-panel/client` 发布（`PanelDetailsProps.status.state` 可选、
  `SessionPanelSectionOwnerProps.presentation` 必填），按需加 devDependency 后 `import type {} from …/client` 拉入声明。
- **0.3.0 的模型目录与远程入口**：类型从 `@deepseek-ai/dsh-api-settings-controller/types` 取（`dsh-api-remotes/client`
  不再导出），调用改 `ctx.remote.models.catalog()` / `initializeDefaultModel`；`dsh-session` 移除 `/surface`、`/fork`
  入口，`isAppendSurfaceEvent` 等从 `/types`（或包根）导入，`foldSurface`/`SessionStore` 值改从 `dsh-session-store`。
- **0.3.0 标准 props 变化**：`useSessionStatus` 已移除（`GlobalStandardProps` = `useSessions` / `useSessionRetainInfo` /
  `useSessionAccess`）；会话列表的键是品牌化 `SessionId`，行对象用 `SessionSummary & { archived?: boolean }` 表达。

## 开发环境工具（根目录统一）

- Prettier（`.prettierrc.json`：无分号/单引号/2 空格/printWidth 100/LF）+ ESLint 9 flat config
  （`eslint.config.mjs`：@eslint/js + typescript-eslint recommended + eslint-config-prettier）+
  `.editorconfig` + `.gitattributes`（eol=lf）；VS Code 已配置保存时 Prettier 格式化 +
  ESLint 自动修复（推荐扩展见 `.vscode/extensions.json`）。
- 根命令：`pnpm lint` / `lint:fix` / `format` / `format:write`
  （pnpm-lock.yaml 与生成物不在格式化范围）。

## 浏览器端自动验证（无头 Chrome + CDP）

**客户端行为一律自己跑断言，不要让用户手动点开页面复现。** 工装已入库：
`scripts/browser-probe.mjs`（CLI）+ `scripts/lib/browser-probe.mjs`（CDP/Chrome/场景库）+
`scripts/lib/browser-auth.mjs`（认证 cookie 现签）；复用 `verify-dsh-local-patches.mjs` 同一份认证
逻辑，无第三方依赖（Node 内置 fetch/WebSocket）。具体场景脚本（`--script` 指向的 `*.mjs`）按需自建。
**理由**：运行时事实（槽位是否被占用、DOM 契约、滚动锚定、console 异常）静态读代码看不到；一条命令就能拿到
硬证据，用户不必当测试机。**具体场景脚本不进本仓库**（内含本机工作区名等真实环境信息，由维护者本地维护），
公共的 CDP 会话层、认证层与通用场景仍入库复用。

### 常用命令

```bash
node scripts/browser-probe.mjs --check-auth                        # 自检：能现签认证 cookie（不打印任何密钥）
node scripts/browser-probe.mjs --scenario conversation             # 当前会话视口指标（滚动位置/行数/折叠行/「加载更早」按钮）
node scripts/browser-probe.mjs --scenario plugins-card --bundle dsh-turn-status   # 打开侧栏「插件」页并断言配置表单
node scripts/browser-probe.mjs --eval "document.title"             # 任意求值（默认先等应用外壳就绪，--no-wait 关闭）
node scripts/browser-probe.mjs --script <自建场景脚本>.mjs          # 复杂场景（多步 + 断言）
# 另有 --wait/--poll/--click-text/--wait-text 等即时断言开关（见 --help）
```

选项：`--origin`（默认 `http://127.0.0.1:3080`）、`--port`（默认 9333，同端口复用实例）、
`--profile`、`--headful`（默认 `--headless=new`）、`--keep-open`、
`--assert-no-errors`（有未捕获异常即退出码 1）、`--no-navigate`（不动用户正在用的窗口）。
`--script` 的脚本以 `default async ({ session, options, waitFor }) => 结果` 形式导出；
未识别的 `--foo-bar 1` 会以 `options.fooBar` 透传给脚本。

### 稳定 DOM 契约（用 data 属性，别用哈希类名）

- `[data-conversation-scroll]` — 会话滚动容器（`scrollTop/clientHeight/scrollHeight` 都在它身上）
- `[data-chat-flow]` — 会话行容器；子节点 `[data-chat-flow-key]` 是**会话行**（0.1.7-rc.1 起由两处渲染，
  要唯一性就用 `[data-conversation-scroll] [data-chat-flow]`）
- `[data-turn-process-hidden]` — 被官方折叠隐藏的行
- `[data-conversation-content]` / `data-content-phase` — 会话主体与其阶段
- `[data-conversation-header-corner]` / `[data-composer-seat]` — header 角落与输入区席位
- `[data-slot]` — 官方槽位挂载点（每个 slot 一个）
- `[data-turn-process] > span` — **回合已结束**后，回合过程按钮内的可见文案（0.1.7 起；旧
  `div[role=status][aria-live=polite]` 已缩成 visuallyHidden，仅供屏幕阅读器）。
  **0.2.0-rc.1 起该按钮只在 `turn.status === 'closed'` 时渲染** —— 运行中去查它是 0 命中。
- `[data-chat-running]` — **运行中**状态容器（0.2.0-rc.1 起，转录区底部 RunningStatus，
  随回合结束卸载）。文案由官方 `TextShimmer` 渲染**两层**：**真实层（用户看到的那一层）是文本节点**
  （`<span class="_content"><span class="_text">深度求索中，用时 12s</span></span>`），
  只有 `aria-hidden` 的扫光层（`_decoration > _sweep > _content _highlight`）带
  `data-shimmer-text` **属性** + CSS `._text[data-shimmer-text]::after { content: attr(…) }`。
  ⇒ **锚点用容器、两种承载都要读写**：只按属性选元素＝只改看不见的扫光层，界面一字不变
  （2026-09-29 真机事故）。样板：`packages/dsh-turn-status/src/client/patcher.ts`，
  它的观察器还多听一路 `attributes`（真实层走 characterData、扫光层走属性）。

官方「加载更早」按钮的定位**按结构**：`[data-chat-flow]` 下**不属于任何 `data-chat-flow-key` 行**的
包裹层里的第一个 `button`（按文案定位会随语言失效）。

### 已知限制与对策

- **DSH 没有会话 URL**（前端 bundle 里 `pushState`/`replaceState`/`location.pathname`/`#/` 全 0 命中）
  ⇒ 不能靠 `--path /session/<id>` 直达会话。**探针 profile 首次要手动种一次**：`--headful --keep-open`
  启动 → 点「选择工作区」→ 选工作区 → 打开一个**有历史**的会话 → 之后复用该 `--profile`。
- **新 profile 打开的是"空白新会话"**（`[data-conversation-scroll]` 在、`[data-chat-flow-key]` 为 0）：
  场景脚本必须显式判断并给出原因，否则会把"没会话"误判成"功能失效"。
- **点「新建会话」不一定真的新建**：DSH 会**复用已存在的空会话**（点击前后 `~/.dsh/sessions/<workspace>/`
  目录 mtime 全不变，只有 `~/.dsh/storages/session_projcache/sessions/<id>.json` 被写）⇒ 复用来的草稿带着
  它当年的历史事件，拿它的状态当"新会话默认值"的证据会被骗。**要断言新会话的默认值，必须按会话 id 变化证明确实新建**；
  做不到就退回产物级探针（直接 `import` 包的 `lib/index.js`）+ 单测。
- **页面是异步渲染的**：CLI 默认先等外壳就绪；刚导航完就读 `document.body.innerText` 会撞 null。
- **场景假设 UI 处于可达状态**：拿不到目标元素时场景**返回诊断**（如 `visibleTitles`）而不是干等超时。
- **冻结/卡顿类复现必须用真实可见窗口**（`--headful`）：headless 复现不了 browser 进程自旋与真实拖拽卡顿，
  只能做功能断言（DOM/滚动位置/console）。
- `/json/list` 多标签时**必须优先选 DSH 那个**（否则挂到 about:blank，"装上了却读不到数据"）；
  遗留无头实例会占着调试端口、使 `--headful` 被"复用"而不产生窗口——启动前先清端口旧实例。

### 铁律（安全与边界）

- **绝不重启、也绝不结束用户的 `dsh web` 与浏览器**（会中断正在进行的工作）；工装只回收**自己 launch**
  的那个 Chrome（`--keep-open` 时保留复用，复用来的实例不杀）。
- 清理临时实验服务器/窗口时按**端口查 PID**再结束，不要按进程名批量杀（`chrome.exe` 里有用户的浏览器）。
- **认证 secret 只现签不落字**：任何诊断输出都不得包含 cookie 值（`--check-auth` 只报名字与长度）。
- 探针 profile 与实验页面/日志一律放系统临时目录，**都不入库**。
- 对**用户正在使用的窗口**只能用 `--no-navigate`（`Page.navigate` 会切会话、清页面状态）。
- 服务端与浏览器端是两件事：`verify-dsh-local-patches.mjs` 只证明"服务端发的是补丁后的 bundle"，
  浏览器端行为一律用本节的工装断言 —— 两者互补，都要跑。
- 探针场景自带**草稿卫生**：composer 草稿按会话持久化在 `localStorage['dsh.conversation.<sessionId>']`，
  ↑ 回忆必然改草稿 ⇒ 草稿非空就跳过该会话、跑完清回空、并读 localStorage 核对；别打开正在运行的会话
  （流式内容会把 `Runtime.evaluate` 拖到 60s 超时）。

## UI 代码风格统一（React）

- **所有插件 client 的 React UI 一律使用 JSX 语法糖，文件扩展名 `.tsx`**；禁止手写
  `jsx()/jsxs()`（`react/jsx-runtime`）或 `createElement()`。构建已配置 `--jsx=automatic`，
  两种写法运行时等价，但 `@types/react` 18 的 `jsx(type, props: unknown)` 签名会**绕过全部属性
  类型检查**，只有 JSX 语法糖才能暴露真实类型错误。
- 判断是否已统一：grep `from ['"]react/jsx-runtime['"]` 与 `\bjsxs?\(\s*[A-Za-z"']`，命中即违规。
- **样式一律 CSS Modules（`.module.css`）+ 构建期 lightningcss 编译**（官方 dsh-css 同构：
  `[hash]_[local]` 哈希类名 + `data-plugin-css` 去重注入 + 类名映射）；禁止手写 CSS 字符串常量 +
  `ensureCardStyles()` 式手动注入。注入到**任意 Document root** 的全局样式走非 module
  `.css` + `cssModules: false` 分支（类名不哈希、仅全局注入）。
- **CSS Modules 的 hash 必须以包为命名空间**：`packages/<包>/scripts/css-modules.mjs` 的 `filename` 用 `pkgId + '/' + fileId`（不是 basename）；否则不同包同名 `.module.css`（如 quick-phrases 与 turn-status 的 `dialog.module.css`）编译出同一 `[hash]_[local]`，后加载包会静默覆盖前一个包的类样式（2026-11-07 实锤：官方 Modal 被 turn-status 旧式 shell 的 padding:20px / border:1px / gap:12px 污染）。
- 删类/删变量后必须 grep 残留引用：CSS Modules 类名引用 typecheck 抓不到（残留 `styles.input` 渲染成
  `className="undefined"`、删 `open` 后静默解析成全局 `window.open`）——"没报错"≠"没用到"。
  守卫：`packages/*/test/style-guards.test.ts`（类名定义↔引用双向校验、0.5px 边框、禁旧 token/硬编码色/死类）。
- 新 import 官方 primitives 的包必须补 `vitest.config.ts` 的 `test.server.deps.inline`，且**收窄到实际
  用到的包名**（宽匹配 `/@deepseek-ai\/dsh-client-ui-/` 会把整条依赖链塞进 Vite 管线、压爆其他包的 5s 超时用例）。

- **自绘拖拽排序一律走 Pointer Events**（`pointerdown` 里 `preventDefault()` + `setPointerCapture`，
  `pointermove` 按行 `getBoundingClientRect().bottom` 现算落位行，**`pointerup` 才提交**）；键盘等价路径挂在
  手柄按钮的 `↑/↓` 上，不另立一套可见箭头；**落位线用伪元素 2px 背景块**（样式守卫只允许 `border` 宽
  `0.5px`）。探针必须用 CDP 真实指针事件（`Input.dispatchMouseEvent`），页面内合成 `PointerEvent` 不经过
  命中测试 ⇒ 假绿。样板 `packages/dsh-model-seat/src/client/SeatCard.tsx`。

- 构建脚本有防呆：源码里出现裸 `.css` 引用即报错（**注释里写 `X.module.css` 也会中招**）；
  删了 `src/**` 里的源文件必须同时删该包的 `lib/`（`.css-src/` 留着旧副本会让 prepare 炸）。

## UI 一致性（最高优先级，反复犯错项）

**所有插件 UI（尤其是「插件」页里的插件配置表单）必须与 DSH 官方 Web UI 风格一致**，
任何新写/重写的表单、弹窗、按钮、徽标都不得自行发明样式。

### 正确做法

0. **插件配置的落点是侧栏「插件」页的 `plugins.bundle.config`（0.1.6-alpha.2 起）**：本仓库每个插件
   本身就是一个组合包（package.json 的 `dsh.bundle.patch` + profile 的 `dsh.profile.bundles` 里逐个列着），
   按**组合包名**注册即可，配置渲染在该组合包页面的「描述与行之间」；官方另提供 `plugins.row.config`
   （键 `<包名>#<行 id>`，用于组合包内**某一行**）与 `plugins.item`（list，**官方插件专用**，
   已被官方 ui-plugin-manager 的四个宿主平面配置页占用）。**设置里的「插件」分区只保留只读清单**
   （官方 ui-settings-plugin-inventory）——插件配置不放那里。注册样板：
   `ctx.slots.inject('plugins.bundle.config', () => ctx.slots.register({ name: 'plugins.bundle.config',
key: '<包名>', locale: NS, inject: () => face }, Component))`，并从
   `@deepseek-ai/dsh-client-ui-plugin-manager/client` 做 **type-only import** 拉入
   `SlotMap['plugins.bundle.config']` 声明（不加则注册处编译失败）。**核查手法：读
   `~/.dsh/profiles/<name>/package.json` 的 `dsh.profile.bundles`——自己的包在不在里面，决定能用哪些 slot。**
1. **0.4.0-rc.1 起设置外壳一律 import 官方 `SettingsForm`，不得自绘**：
   `@deepseek-ai/dsh-client-ui-primitives/client` 已直接导出 `SettingsForm`（unavailable / 只读 /
   失败 / 保存页脚）+ `SettingsValueField`（文本·数字·密钥单行输入）+ `SettingsFormModel`
   （暂存·脏标记·覆盖标记·校验·保存·失败）+ `Switch` / `Button` / `Tag` / `SegmentedControl`。
   官方控件只有「文本/数字/密钥」三种字段形态；布尔用 `Switch`，枚举/多行用自绘字段，但**外壳、
   只读提示、失败提示与保存按钮必须交给 `SettingsForm`**（2026-12-27 五页统一，旧自绘 footer/save 已删）。
   页面负责标题、图标与面包屑，表单不自绘这些。**表单字段必须 `.volatile()`**——否则官方
   volatileForm 丢弃整条描述符、设置页恒显示「不可配置」（静默、无异常、typecheck 不报）；
   读值一律 `.get()` 并兜底 schema 默认。
2. 已获批准的参考模板（照抄即可，官方同构哈希类名）：
   - **配置表单（0.4.0-rc.1 起的最新基准）**：`packages/dsh-turn-status/src/client/StatusCard.tsx`
     （官方 SettingsForm + SettingsValueField + Switch + Button + Tag）与其 `card.module.css`
     （只保留多行字段行几何）；`dsh-session-navigation` 的 ConfigCard/KeybindingField/TagManager
     是「官方外壳 + 自定义字段 + 行内官方 Button」的完整样板。
   - 弹窗类：`dsh-turn-status` 的 `dialog.module.css` + `generate-dialog.tsx`（官方 Modal 的可滚动消费者范式，见下条 11）。
3. 必须使用的官方 design token（禁止硬编码 hex、禁止旧 token）：
   - 表单容器：`.form { flex-direction: column; display: flex }`（**无边框、无底色、无圆角**）
   - 字段行：`.field { gap: 6px; padding: 12px 0; display: flex }`；字段间发丝线
     `0.5px solid var(--dsw-alias-border-l2)`。**混排官方 `SettingsValueField` 与自绘字段时**，
     两边各自的 `.field + .field` 是不同哈希前缀、互不相认，统一在表单容器写
     `.form > * + * { border-top: 0.5px solid var(--dsw-alias-border-l2) }`。
   - 输入框：`0.5px solid var(--dsw-alias-border-l4)` + `--dsw-alias-bg-layer-3`、
     `height: 34px`、`border-radius: var(--dsw-radius-md)`（**12px，旧 8px 基准作废**）；
     focus-visible 边框 `--dsw-alias-state-business-primary` + `outline: none`；
     `[aria-invalid=true]` 边框 `--dsw-alias-state-error-primary`
   - 文字：标签 13px/500/1.5、`--dsw-alias-label-primary`；提示 12px/1.5、
     `--dsw-alias-label-tertiary`；次要文字 `--dsw-alias-label-secondary`
   - 强调/焦点：`--dsw-alias-brand-primary`（品牌强调）、官方 focus ring
     `var(--dsw-focus-ring-width) solid var(--dsw-focus-ring-color, var(--dsw-alias-state-business-primary))`；
     checkbox `accent-color: var(--dsw-alias-button-info-fill)`
   - 徽标/胶囊：一律官方 `Tag tone="neutral"`（不手绘胶囊）
   - 主按钮：优先官方 `Button` / `SettingsForm` 的保存按钮；自绘时
     `background: var(--dsw-alias-label-primary); color: var(--dsw-alias-bg-layer-3)`、
     `border: 1px solid transparent`、`border-radius: var(--dsw-radius-md)`、padding 5px 14px、
     13px/1.5；disabled `opacity: .4`；focus-visible 用上面的 focus ring
   - 错误：`--dsw-alias-label-error` 只出现在官方 `SettingsForm.failed` 内部；插件自己的
     CSS/字段校验一律用 `--dsw-alias-state-error-primary`（`dsh-session-navigation` 的
     `style-guards.test.ts` 甚至禁止其 CSS 出现 `--dsw-alias-label-error`）
4. 必须保留的交互细节：字段间 `0.5px` `border-top` 分隔、保存按钮 disabled 态（opacity 0.4）、
   链接式按钮 hover 变 `label-primary`（包进 `@media (hover: hover)`）、focus-visible 焦点环；
   官方 reset 链接**不随 disabled 改变透明度**，只把 cursor 设回 default。
5. 配置表单 JSX 结构（0.4.0-rc.1 起）：外层直接用官方 `SettingsForm`（传 labels、state、
   onSave、onDiscard），children 里放 `<div className={styles.form}>` + 字段行。
   **没有手绘 readOnly/unavailable `<p>`、没有手绘 footer/save、没有折叠头、没有「未保存」徽标、
   没有「放弃修改」按钮** —— 这些都由官方 `SettingsForm` 按 props 渲染。state 映射约定：
   `available = ready`、`writable`、`dirty = dirty && writable`、`invalid = 字段校验`、`saving`、
   `failed = status === 'error'`；`onDiscard` 负责丢弃暂存。官方 `blocked = !dirty || invalid || saving`，
   命名空间未就绪时不要在组件里提前 return，交给 `available` 渲染 unavailable 文案。
6. **交互原子一律 import 官方 primitives（不再逐字镜像 CSS）**：`@deepseek-ai/dsh-client-ui-primitives`
   的运行时组件可直接用，**第三方插件 bundle 在运行时也能解析它**（2026-09-18 真机验证，console 零报错）：
   `Button`（primary/ghost/outline/toolbar × md36/sm28）、`Input`、`Checkbox`、
   `Switch`、`Tag`、`StateDot`、`Modal`、`Icon*Outline*`、
   `TextShimmer`（"运行中"扫光动效；**0.2.0 起签名放宽**为
   `{ children: ReactNode; active?: boolean; className?; contentClassName? }`，并且**官方 RunningStatus 自己就用它**
   —— 字符串 children 渲染两层（真实层文本节点 + 扫光层 `data-shimmer-text` 属性），
   见「稳定 DOM 契约」那条）；
   自己的 `.module.css` 只写布局 + 必要的几何对齐。**动效要挂到官方自有 DOM 节点上时组件用不上**
   （它只能渲染自己的 span）——此时逐字镜像它的 CSS，自己写 `data-text-shimmer` 与
   `--dsh-text-shimmer-spread`。
   **图标**：用 `IconXxxOutlineRegular`（1px 描边）/ `IconXxxOutlineMedium`（1.3px 描边），**尺寸走 `size` prop**（默认 16）。五个坑：
   1. **`Input` 的 `className` 落在最外层 wrapper `<span>` 上**（原生 input 在里面）——flex 比例等
      布局写在 wrapper 上；测试里查询也要改成 `.<wrapper> input`。**行内动作按钮的稳定性不要靠类名**：
      用 `data-mcp-*` 之类自有 data 属性做测试/探针钩子（见「浏览器端自动验证」的稳定 DOM 契约）。
   2. **`Input` wrapper 是 `content-box`**：要贴官方字段的 `height:34px` 必须显式
      `box-sizing:border-box`（否则比同屏官方字段高 1px）。错误态边框用
      `.inputInvalid.inputInvalid.inputInvalid` 压过官方 `.wrap:focus-within`（错误优先于聚焦）。
      **primitives 的 Input 是工具条形态**（32px / `bg-layer-1` / 14px），**表单字段要按同屏官方配置表单
      `fields.module.css` 基准**（34px / `bg-layer-3` / 13px）覆盖几何与底色。
   3. **官方 `Modal` 自 0.3.0-rc.1 起已有 `useModalLayer` 焦点管理**（顶层独占 Esc/Tab、按
      `[data-modal-autofocus]` 初始聚焦、关闭还原触发元素、触发元素已卸载则退回下层弹窗）。**不要**再重写一套
      焦点陷阱与顶层官方层抢焦点；`busy` 时仍要把 `onClose` 换成 no-op（一处同时禁用 Esc 与遮罩）。
   4. **vitest 必须 inline 官方 client-ui 包**：它们自带 `.module.css`，externalize 后交给 Node 原生 ESM
      会报 `Unknown file extension ".css"`；inline 收窄到实际用到的包名（见「UI 代码风格统一」末条）。
   5. **`StateDot`/`Tag`/`Switch` 不接受任意透传属性**（签名很窄）：别指望 `data-*` 穿透，
      断言用它们自己的 `data-state`/`data-tone`/`role="switch"`；自己的测试标记类直接 `className` 传。
7. **「管理台」型页面（不是配置表单）的形态**：页面已自绘包名/描述，条目只画**操作区标题行**（14px/500 标题 +
   12px secondary 计数 + 右侧主按钮）、行列表（`border-bottom: 0.5px` hairline、padding 12px 2px、末行无分隔）、
   空态与未就绪占位（`<p role="status">`，不静默留白）。行内动作用 `Button size="sm" variant="ghost"`，
   危险动作是同款 + 本地 `.danger` 色类（双类名提高特异性）。管理台的就绪判定看**自身数据面**（如 list 请求成败）。
   **行的内部结构照官方 `ui-plugin-manager` 的清单行**（`row / rowLine / rowMain / actions`，可直接读它
   `lib/client.js` 里的内联 CSS）：`.row{gap:16px}` 里放「状态点(flex:none) + **身份列 `flex:1; min-width:0`**
   - 徽标/开关/动作(flex:none)」。三条硬约束：① **整行不许出现 `margin-left:auto`** —— 弹性行里两个 auto
     外边距会把剩余空间**平分**，控件被推到行中间、中间留一条谁也不挨着的空档（实测现场：开关落在行中部，
     开关与动作区之间又空 175px，两处都像排版坏了）；余量一律交给那个 `flex:1` 的身份列独占。
     ② **身份列写成两行**（官方 `rowMain` 是「id + module」）：第二行给一行 `11.5px` 等宽 tertiary 的
     **端点摘要**（stdio 给命令行、http 给 URL，`text-overflow:ellipsis` + `title` 给全值）——不给这行，
     列表就只剩「一堆名字」，窄信息配宽行必然显空；**URL 里的 userinfo（`https://user:pass@…`）上屏前必须剥掉**。
     ③ **不要自创「悬停淡出动作」**：官方该页只有 `:disabled{opacity:.5}`，没有整组动作淡到 0.6 的写法，
     而半透明会把 13px 文字压到对比度线以下（要安静就用官方 ghost 按钮自带的 hover 底色）。
8. **插件图标（「插件」页卡片与行首）走 manifest 声明，不写代码**：`package.json` **顶层** `icon` 字段
   （官方 `DshPackageManifest.icon`），值是**相对 manifest 目录**的路径，扩展名限
   `.svg/.png/.jpg/.jpeg/.webp`、**≤256 KiB**、realpath 解析后必须仍在包目录内。读取器是官方
   `dsh-app-boot` 的 `readPluginMeta`/`iconOf`（经 dsh-plugin-manager 的 host 半下发给客户端），
   产出 **base64 data URL**；客户端用 `<img className="packageImage" width={size}>` 渲染（卡片 36 / 行 30，
   外层是 48/40px + `border-radius:10px` 的瓦片，`object-fit:contain`）。**缺省或解码失败即回落官方
   `PluginArtworkDefault`（行首回落 `PluginArtworkSubagent`）**——忘了配不会报错，只是"看着像默认图标"；
   也别与官方内置图标混为一谈（`PluginArtwork*` 按注册 id 硬编码在客户端 `ITEM_ARTWORK` 表里，第三方拿不到）。
   三条硬约束：① **同时把图标加进 `files`**，否则 tarball 里根本没有；② 画布按官方 **36×36** 网格
   （与 `PluginArtwork*` 同格）；③ **`<img>` 里的 SVG 拿不到 `currentColor`、也不跟随页面主题**
   （DSH 主题不是 `prefers-color-scheme` 驱动）⇒ 颜色必须在 SVG 里定死，用**官方品牌色板**：
   主形 `#67C7FE → #3F77D8` 蓝色线性渐变，点缀 `#45D9E7` 青 / `#F2AF63` 橙（板来自官方实验包的
   `icon.svg` 实拍，非臆造）。**彩色图标一律纯填充、无描边**，形制抄那两个官方样例：单渐变整体填充
   （voice-input）或多色块面 + 渐变（agent-team）。本仓库活跃的 6 个插件（`dsh-model-seat` / `dsh-session-navigation` / `dsh-subagent-info` / `dsh-quick-phrases` /
   `dsh-subagent-models` / `dsh-turn-status`）已按此补齐（`packages/*/icon.svg`）。
9. **插件标题与描述的本地化走包内 `locale/<语言>.json`（官方 `readPluginMeta`），不是 README**：形状
   `{ "meta": { "title": "…", "description": "…" } }`，放 `locale/en.json` + `locale/zh.json`。
   宿主以 `<包名>/locale/en.json` 为**锚点**、扫**同目录**下所有 `<语言>.json`（文件名须匹配
   `/^[A-Za-z]{2,8}(?:-[A-Za-z0-9]{1,8})*$/`），拼成 `{ en: 回退, zh: … }` 交给客户端按当前语言挑
   （官方 `resolveText`：先 `zh` 后 `en`）。**两条硬约束**：① `exports` 必须有
   `"./locale/*.json": "./locale/*.json"`——资源解析走 **Node 内部 ESM 解析器**，缺这条会
   `ERR_PACKAGE_PATH_NOT_EXPORTED`，而该错误被**当作"没有元数据"静默回退**到 `package.json` 的
   `description`（现象：图标、开关、插件本身都正常，只有文案还是中英混排）；② `files` 必须有
   `locale/*.json`。`package.json.description` 只写英文（回退 + npm 展示那一条）。缺 `locale/` 时
   `title` 回退成**包名**、`description` 回退成 manifest 描述。本仓库活跃的 6 个插件（清单见上条 8）已按此补齐，
   **注意**：官方 `README.i18n.yaml` +
   `README.zh.md` 是它们仓库内的**文档双语配对记录**（供 `verify-translation-pairing` 脚本用），
   与插件页显示的文案无关——别照着那个做。
   **插件「详情」页同样由 `locale/<lang>.json` 的 `meta.detail` 指向包内 Markdown**（如 `docs/DETAIL.md` / `docs/DETAIL.zh.md`）：渲染完整 GFM，**可多张相对图片 + 分节说明**（官方"零或一张图"只是建议、非硬限制）；相对图片按「文档所在目录」解析（png/jpg/jpeg/gif/webp/avif/svg），而**原始 HTML（`<picture>`/`<img>`）一律被丢弃** ⇒ 详情文档只写纯 Markdown，别用 `<picture>` 做双主题。`files` 必须含 `docs`。
10. **全屏 overlay（`shell.overlay` 槽）必须让出官方 Desktop 的窗口 chrome**：Windows 桌面壳走
    `titleBarOverlay`（高 40px），preload 在 `<html>` 上打 `data-windows-titlebar` 并把
    `--dsh-windows-titlebar-height` 设成 40px；这 40px 里浮着 preload 注入的 Desktop 菜单条
    （shadow host、fixed、**z-index 1100**）与原生窗口控件。全屏页若是 `position: fixed; inset: 0`
    且 z-index < 1100，标题会压住菜单条、右上角按钮会钻进窗口控件底下。**基准 = 官方
    `PlatformOverlay.module.css`（ui-settings-account）：`[data-windows-titlebar] .overlay` 加
    `padding-top: var(--dsh-windows-titlebar-height)`、`.header` 加 `app-region: drag`、
    其中的控件加 `no-drag`；macOS（`html[data-platform='darwin']`）给红绿灯让出 100.667px。**
    两条配套事实：① **`immersive: true` 官方不认**（0.1.7-rc.1 的前端 bundle 与 slot 注册器里
    全无该字样），别指望它隐藏窗口控件；② 这类 overlay 要自带**稳定 data 契约**（类名是
    CSS Modules 哈希），否则探针无从定位。
    **别把同一套避让套到 `main` 槽的主面板上**：Windows 主面板本身已从标题栏下方开始，再无条件加
    `--dsh-frame-top-clearance` 会重复让出一次（2026-12-02 会话地图顶部整条空白）；主面板只在
    `[data-platform='darwin']` 下补 48px 红绿灯带。
11. **官方 `Modal` 是「确认框」不是「放内容的盒子」——放表单必须按它的消费者契约传三个参数**：
    `.dialog` 固定 `width: min(380px, 100%)` + `overflow: hidden` 且**自身不带滚动**；官方注释
    点名的做法（参考实现 = `RiskConfirmation.module.css`）是
    `className`（限宽 + `max-height: 100%`）+ `contentClassName`（`min-height: 0; overflow-y: auto;
overscroll-behavior: contain`，唯一滚动区）+ `footer` 属性（动作条常驻卡片底部，不随内容滚走）。
    第三方插件用 `className` 覆盖宽度时必须**叠双类名提权**（如 `.dialog.dialog { width: min(560px, 100%) }`）：
    官方 `.dialog` 与消费者类同为单类选择器时，插件 CSS 注入顺序不保证稳定，会退回官方的 380px。
    三条硬约束：① **`className` 里必须显式 `box-sizing: border-box`** —— 官方 `.dialog` 自带
    `padding: 0 0 24px` 且 DSH 没有全局 reset（官方 `Input` 的 wrapper 也是 content-box），
    content-box 下 `max-height: 100%` 只压内容盒、24px 下内边距加在外面 ⇒ 卡片比 `.root` 内边距盒
    高 24px（1584×905 视口实测 881 vs 857），上下各被切 12px，等于没修。② **别抄官方那条
    `@supports (height: 100dvh) { max-height: calc(100dvh - 48px) }`**：它漏掉桌面壳顶部 40px
    窗口 chrome，而 `max-height: 100%` 相对 `.root` 内边距盒解析、已经把 clearance 算进去了。
    ③ 官方 `Modal` 的 `useModalLayer` 负责顶层焦点（Esc/Tab、`[data-modal-autofocus]` 初始焦点、关闭还原
    触发元素，已卸载则退回下层弹窗）⇒ 嵌套确认框可直接用第二个官方 `Modal`；busy 时仍要自己把 `onClose`
    换成 no-op。自建 probe 断言几何/滚动、嵌套焦点与列表行排版。

### 禁止（旧风格，已废弃）

- `--dsw-alias-border-l1`、`--dsw-alias-bg-card`、`--dsw-alias-accent-solid`、
  `--dsw-alias-badge-bg`、`--dsw-alias-state-*`、`--dsw-font-*` 等旧 token
- 16px/10px 圆角、带边框的 reset 按钮、硬编码 `#e6e6e6`/`#4d6bfe`/`#fff` 等颜色

## 教训记录

开发过程的现场取证（命令 / 日志 / 被推翻的旧结论）与逐条「症状 → 规则」速查表**不进本仓库**，
保存在维护者的本地笔记里。本文件只保留"下次还要照着做"的结论：

- 出现"冻结 / 卡顿、滚动位置漂移、功能静默失效（无报错但全灭）、插件没注册 / 没生效、升级后
  `failed to import` 或裸 400、打包 / lockfile 报错、探针假绿"这类症状时，先按关键词在本地笔记里
  定位，再回到上面的规则小节核对做法。
- **改变了做法就改上面的规则小节**；取证过程留本地，别塞回本文件（与全局 `~/.dsh/AGENTS.md`
  共享 65,536 B 预算，写爆会让全局那份被整份丢弃）。
